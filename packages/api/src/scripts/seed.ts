import { ExecArgs } from "@medusajs/framework/types";
import { randomBytes } from "node:crypto";
import {
  ContainerRegistrationKeys,
  Modules,
} from "@medusajs/framework/utils";
import { AttributeType } from "@mercurjs/types";
import { createProductAttributesWorkflow } from "@mercurjs/core/workflows";
import {
  createWorkflow,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import {
  createApiKeysWorkflow,
  createProductCategoriesWorkflow,
  createRegionsWorkflow,
  createSalesChannelsWorkflow,
  createTaxRegionsWorkflow,
  linkSalesChannelsToApiKeyWorkflow,
  updateStoresStep,
  updateStoresWorkflow,
} from "@medusajs/medusa/core-flows";

import { seedCatalog, updateStoreCurrencies } from "./seed-catalog.data";
import { seedDemoSellers } from "./seed-sellers";
import { seedProductsAndOffers } from "./seed-offers";

export function assertSafeSeedEnvironment(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV === "production" || env.MEDUSA_ENVIRONMENT === "production") {
    throw new Error("DEMO SEED REFUSED: Demo seed script must never run in production");
  }
}

export function resolveDemoSellerPassword(env: NodeJS.ProcessEnv = process.env): string {
  assertSafeSeedEnvironment(env);
  if (env.DEMO_SELLER_PASSWORD && env.DEMO_SELLER_PASSWORD.trim().length >= 8) {
    return env.DEMO_SELLER_PASSWORD.trim();
  }
  if (env.NODE_ENV === "test") {
    return "DemoSellerTestPassword2026!";
  }
  if (env.NODE_ENV === "development") {
    return "DevSellerPassword2026!";
  }
  return randomBytes(16).toString("base64url");
}

export default async function seedDemoData({ container }: ExecArgs) {
  assertSafeSeedEnvironment();
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const link = container.resolve(ContainerRegistrationKeys.LINK);
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const salesChannelModuleService = container.resolve(Modules.SALES_CHANNEL);
  const storeModuleService = container.resolve(Modules.STORE);

  // DoğruAdres operates in Turkey; seed data uses Turkish region and TRY currency.
  const countries = ["tr"];

  logger.info("Seeding store data...");
  const [store] = await storeModuleService.listStores();
  let defaultSalesChannel = await salesChannelModuleService.listSalesChannels({
    name: "Default Sales Channel",
  });

  if (!defaultSalesChannel.length) {
    const { result: salesChannelResult } = await createSalesChannelsWorkflow(
      container
    ).run({
      input: {
        salesChannelsData: [
          {
            name: "Default Sales Channel",
          },
        ],
      },
    });
    defaultSalesChannel = salesChannelResult;
  }

  await updateStoreCurrencies(container).run({
    input: {
      store_id: store.id,
      supported_currencies: [
        {
          currency_code: "try",
          is_default: true,
        },
      ],
    },
  });

  await updateStoresWorkflow(container).run({
    input: {
      selector: { id: store.id },
      update: {
        name: 'Mercur Marketplace',
        default_sales_channel_id: defaultSalesChannel[0].id,
      },
    },
  });
  logger.info("Seeding region data...");
  const regionModuleService = container.resolve(Modules.REGION);

  const existingRegions = await regionModuleService.listRegions({}, {
    relations: ["countries"],
  });

  const assignedCountries = new Set<string>();
  for (const r of existingRegions) {
    for (const c of r.countries || []) {
      assignedCountries.add(c.iso_2);
    }
  }

  const unassignedCountries = countries.filter(c => !assignedCountries.has(c));

  let region;
  if (unassignedCountries.length === 0) {
    region = existingRegions.find(r =>
      r.countries?.some(c => countries.includes(c.iso_2))
    ) || existingRegions[0];
    logger.info("Countries already assigned to a region, skipping region creation.");
  } else if (unassignedCountries.length < countries.length) {
    logger.info(`Some countries already assigned, creating region with: ${unassignedCountries.join(", ")}`);
    const { result: regionResult } = await createRegionsWorkflow(container).run({
      input: {
        regions: [
          {
            name: "Türkiye",
            currency_code: "try",
            countries: unassignedCountries,
            payment_providers: ["pp_system_default"],
          },
        ],
      },
    });
    region = regionResult[0];
  } else {
    const { result: regionResult } = await createRegionsWorkflow(container).run({
      input: {
        regions: [
          {
            name: "Türkiye",
            currency_code: "try",
            countries,
            payment_providers: ["pp_system_default"],
          },
        ],
      },
    });
    region = regionResult[0];
  }
  logger.info("Finished seeding regions.");

  logger.info("Seeding tax regions...");
  const taxModuleService = container.resolve(Modules.TAX);
  const existingTaxRegions = await taxModuleService.listTaxRegions();
  const existingCountryCodes = new Set(existingTaxRegions.map((tr) => tr.country_code));
  const countriesToCreate = countries.filter((c) => !existingCountryCodes.has(c));

  if (countriesToCreate.length > 0) {
    await createTaxRegionsWorkflow(container).run({
      input: countriesToCreate.map((country_code) => ({
        country_code,
        provider_id: "tp_system",
      })),
    });
  } else {
    logger.info("Tax regions already exist, skipping.");
  }
  logger.info("Finished seeding tax regions.");

  logger.info("Seeding publishable API key data...");
  let publishableApiKey;
  const { data } = await query.graph({
    entity: "api_key",
    fields: ["id"],
    filters: {
      type: "publishable",
    },
  });

  publishableApiKey = data?.[0];

  if (!publishableApiKey) {
    const {
      result: [publishableApiKeyResult],
    } = await createApiKeysWorkflow(container).run({
      input: {
        api_keys: [
          {
            title: "Webshop",
            type: "publishable",
            created_by: "",
          },
        ],
      },
    });

    publishableApiKey = publishableApiKeyResult
  }

  try {
    await linkSalesChannelsToApiKeyWorkflow(container).run({
      input: {
        id: publishableApiKey.id,
        add: [defaultSalesChannel[0].id],
      },
    });
  } catch (error: unknown) {
    // Ignore if link already exists
    if (!(error instanceof Error && error.message.includes("already"))) {
      throw error;
    }
    logger.info("Sales channel already linked to API key, skipping.");
  }
  logger.info("Finished seeding publishable API key data.");

  logger.info("Seeding product categories...");
  const productModule = container.resolve(Modules.PRODUCT);

  // Departments (roots) and their sub-categories; array order sets nav `rank`.
  const CATEGORY_TREE: Record<string, string[]> = {
    Sandals: ["Slides", "Flip Flops", "Clogs"],
    Sneakers: ["Low Top", "High Top", "Retro"],
    Boots: ["Chelsea Boots", "Winter Boots", "Work Boots"],
    Sport: ["Football", "Running", "Basketball"],
    Accessories: ["Bags", "Headwear", "Wallets"],
  };
  const parentNames = Object.keys(CATEGORY_TREE);
  const childNames = Object.values(CATEGORY_TREE).flat();

  const existingCats = await productModule.listProductCategories({
    name: [...parentNames, ...childNames],
  });
  const catByName = new Map(existingCats.map((c) => [c.name, c]));

  const missingParents = parentNames.filter((name) => !catByName.has(name));
  if (missingParents.length) {
    const { result } = await createProductCategoriesWorkflow(container).run({
      input: {
        product_categories: missingParents.map((name) => ({
          name,
          is_active: true,
          rank: parentNames.indexOf(name),
        })),
      },
    });
    result.forEach((c) => catByName.set(c.name, c));
  }

  const childInputs: {
    name: string;
    is_active: boolean;
    rank: number;
    parent_category_id: string;
  }[] = [];
  for (const parent of parentNames) {
    CATEGORY_TREE[parent].forEach((childName, rank) => {
      if (!catByName.has(childName)) {
        childInputs.push({
          name: childName,
          is_active: true,
          rank,
          parent_category_id: catByName.get(parent)!.id,
        });
      }
    });
  }
  if (childInputs.length) {
    const { result } = await createProductCategoriesWorkflow(container).run({
      input: { product_categories: childInputs },
    });
    result.forEach((c) => catByName.set(c.name, c));
  }
  logger.info("Finished seeding product categories.");

  // Global product attributes (Mercur product-attribute module). Each is a
  // multi_select variant axis so it maps to a native Medusa product option and
  // powers `/store/products` filtering via `variants.options`. Products restrict
  // Color/Condition to a single value each, so variant count stays size-driven.
  logger.info("Seeding global product attributes...");

  const FOOTWEAR_SIZES = ["40", "41", "42", "43", "44", "45"];
  const COLOR_VALUES = [
    "Black",
    "White",
    "Grey",
    "Brown",
    "Beige",
    "Green",
    "Blue",
    "Red",
    "Yellow",
    "Orange",
    "Purple",
    "Pink",
    "Multicolor",
  ];
  const CONDITION_VALUES = ["New", "Like New", "Used"];

  const ATTRIBUTE_DEFS = [
    { name: "Size", handle: "size", values: FOOTWEAR_SIZES },
    { name: "Color", handle: "color", values: COLOR_VALUES },
    { name: "Condition", handle: "condition", values: CONDITION_VALUES },
  ];

  type SeededAttribute = {
    id: string;
    handle: string;
    values: { id: string; name: string }[];
  };

  const loadAttributes = async () => {
    const { data } = await query.graph({
      entity: "product_attribute",
      fields: ["id", "handle", "values.id", "values.name"],
      filters: {
        handle: ATTRIBUTE_DEFS.map((a) => a.handle),
        product_id: null,
      },
    });
    return new Map(
      (data as SeededAttribute[]).map((a) => [a.handle, a])
    );
  };

  let attrByHandle = await loadAttributes();
  const missingAttrs = ATTRIBUTE_DEFS.filter((a) => !attrByHandle.has(a.handle));

  if (missingAttrs.length) {
    await createProductAttributesWorkflow(container).run({
      input: {
        attributes: missingAttrs.map((attr, index) => ({
          name: attr.name,
          handle: attr.handle,
          type: AttributeType.MULTI_SELECT,
          is_variant_axis: true,
          is_filterable: true,
          rank: index,
          values: attr.values.map((name, rank) => ({ name, rank })),
        })),
      },
    });
    attrByHandle = await loadAttributes();
  }

  const sizeAttr = attrByHandle.get("size")!;
  const colorAttr = attrByHandle.get("color")!;
  const conditionAttr = attrByHandle.get("condition")!;

  const valueId = (attr: SeededAttribute, name: string) =>
    attr.values.find((v) => v.name === name)?.id;

  const COLOR_KEYWORDS: [string, string][] = [
    ["black", "Black"],
    ["white", "White"],
    ["pearl", "White"],
    ["cream", "Beige"],
    ["sand", "Beige"],
    ["beige", "Beige"],
    ["wheat", "Beige"],
    ["tan", "Beige"],
    ["nubuck", "Beige"],
    ["grey", "Grey"],
    ["gray", "Grey"],
    ["anthracite", "Grey"],
    ["quarry", "Grey"],
    ["graphite", "Grey"],
    ["platinum", "Grey"],
    ["brown", "Brown"],
    ["chocolate", "Brown"],
    ["cocoa", "Brown"],
    ["wood", "Brown"],
    ["hickory", "Brown"],
    ["chestnut", "Brown"],
    ["roast", "Brown"],
    ["truffle", "Brown"],
    ["olive", "Green"],
    ["camo", "Green"],
    ["neon", "Green"],
    ["green", "Green"],
    ["sapphire", "Blue"],
    ["cobalt", "Blue"],
    ["turquoise", "Blue"],
    ["aurora", "Blue"],
    ["blue", "Blue"],
    ["maroon", "Red"],
    ["red", "Red"],
    ["yellow", "Yellow"],
    ["orange", "Orange"],
    ["purple", "Purple"],
    ["pink", "Pink"],
    ["multi", "Multicolor"],
  ];
  const mapColor = (colorway: string) => {
    const c = colorway.toLowerCase();
    for (const [keyword, color] of COLOR_KEYWORDS) {
      if (c.includes(keyword)) {
        return color;
      }
    }
    return "Multicolor";
  };
  const conditionForIndex = (index: number) =>
    ["New", "New", "New", "Like New", "Used"][index % 5];

  logger.info("Finished seeding global product attributes.");

  const sellers = await seedDemoSellers({
    container,
    query,
    link,
    logger,
    region,
    store,
    defaultSalesChannel,
    countries,
    sellerPassword: resolveDemoSellerPassword(),
  });

  await seedProductsAndOffers({
    container,
    query,
    logger,
    sellers,
    footwearSizes: FOOTWEAR_SIZES,
    categoryTree: CATEGORY_TREE,
    catByName,
    sizeAttr,
    colorAttr,
    conditionAttr,
    valueId,
    mapColor,
    conditionForIndex,
  });

  logger.info("Finished seeding.");
}
