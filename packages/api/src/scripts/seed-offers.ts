import type { ExecArgs } from "@medusajs/framework/types";
import {
  ProductStatus,
  type CreateOfferDTO,
  type CreateProductDTO,
} from "@mercurjs/types";
import {
  createOffersWorkflow,
  createProductsWorkflow,
} from "@mercurjs/core/workflows";
import { seedCatalog } from "./seed-catalog.data";
import type { SeededSeller } from "./seed-sellers";

export type SeededAttribute = {
  id: string;
  handle: string;
  values: { id: string; name: string }[];
};

export async function seedProductsAndOffers(params: {
  container: ExecArgs["container"];
  query: any;
  logger: any;
  sellers: SeededSeller[];
  footwearSizes: string[];
  categoryTree: Record<string, string[]>;
  catByName: Map<string, { id: string }>;
  sizeAttr: SeededAttribute;
  colorAttr: SeededAttribute;
  conditionAttr: SeededAttribute;
  valueId: (attr: SeededAttribute, name: string) => string | undefined;
  mapColor: (colorway: string) => string;
  conditionForIndex: (index: number) => string;
}): Promise<void> {
  const {
    container,
    query,
    logger,
    sellers,
    footwearSizes,
    categoryTree,
    catByName,
    sizeAttr,
    colorAttr,
    conditionAttr,
    valueId,
    mapColor,
    conditionForIndex,
  } = params;

  const primarySeller = sellers[0];
  logger.info("Seeding product data...");

  const catalog = seedCatalog;

  const slugify = (value: string) =>
    value
      .toLowerCase()
      .replace(/'/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");

  const usedHandles = new Set<string>();
  const uniqueHandle = (title: string) => {
    const base = slugify(title);
    let handle = base;
    let n = 2;
    while (usedHandles.has(handle)) {
      handle = `${base}-${n++}`;
    }
    usedHandles.add(handle);
    return handle;
  };

  const childCursor: Record<string, number> = {};
  const nextChildId = (parent: string) => {
    const children = categoryTree[parent];
    const i = (childCursor[parent] ?? 0) % children.length;
    childCursor[parent] = i + 1;
    return catByName.get(children[i])!.id;
  };

  const products: CreateProductDTO[] = catalog.map((item, index) => {
    const handle = uniqueHandle(item.title);
    const skuBase = handle.toUpperCase().replace(/-/g, "");
    const images = item.images.map((url) => ({ url }));

    const color = mapColor(item.colorway);
    const condition = conditionForIndex(index);

    const attributes = [
      ...(item.footwear
        ? [
            {
              id: sizeAttr.id,
              value_ids: footwearSizes.map((size) =>
                valueId(sizeAttr, size)
              ).filter((id): id is string => Boolean(id)),
            },
          ]
        : []),
      {
        id: colorAttr.id,
        value_ids: [valueId(colorAttr, color)].filter(
          (id): id is string => Boolean(id)
        ),
      },
      {
        id: conditionAttr.id,
        value_ids: [valueId(conditionAttr, condition)].filter(
          (id): id is string => Boolean(id)
        ),
      },
    ];

    const variants = item.footwear
      ? footwearSizes.map((size) => ({
          title: `EU ${size}`,
          sku: `${skuBase}-EU${size}`,
          options: { Size: size, Color: color, Condition: condition },
        }))
      : [
          {
            title: "One Size",
            sku: `${skuBase}-OS`,
            options: { Color: color, Condition: condition },
          },
        ];

    return {
      title: item.title,
      category_ids: [nextChildId(item.category)],
      description: item.description,
      handle,
      weight: item.footwear ? 1200 : 400,
      status: ProductStatus.PUBLISHED,
      thumbnail: images[0].url,
      images,
      attributes,
      variants,
    };
  });

  const { data: existingProducts } = await query.graph({
    entity: "product",
    fields: ["id", "handle"],
    filters: {
      handle: products
        .map((product) => product.handle)
        .filter((handle): handle is string => Boolean(handle)),
    },
  });
  const existingHandles = new Set((existingProducts || []).map((p: any) => p.handle));
  const productsToCreate = products.filter((p) => !existingHandles.has(p.handle));

  if (productsToCreate.length > 0) {
    await createProductsWorkflow(container).run({
      input: {
        created_by: primarySeller.memberId,
        products: productsToCreate,
      },
    });
    logger.info(`Finished seeding ${productsToCreate.length} products (${products.length - productsToCreate.length} already existed).`);
  } else {
    logger.info(`All ${products.length} products already exist, skipping product creation.`);
  }

  logger.info("Creating randomized offers across sellers...");

  let rngState = 0x9e3779b9;
  const rand = () => {
    rngState = (rngState + 0x6d2b79f5) | 0;
    let t = rngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const randInt = (min: number, max: number) =>
    min + Math.floor(rand() * (max - min + 1));

  const priceByHandle = new Map(
    products.map((product, index) => [product.handle, catalog[index].price])
  );
  const { data: seededProducts } = await query.graph({
    entity: "product",
    fields: ["id", "handle", "variants.id", "variants.sku"],
    filters: {
      handle: products
        .map((product) => product.handle)
        .filter((handle): handle is string => Boolean(handle)),
    },
  });

  const offers: CreateOfferDTO[] = [];

  for (const product of seededProducts) {
    const basePrice = priceByHandle.get(product.handle) ?? 50;
    const shuffledSellers = [...sellers].sort(() => rand() - 0.5);
    const participantCount = randInt(1, sellers.length);
    const participants = shuffledSellers.slice(0, participantCount);

    for (const seller of participants) {
      for (const variant of product.variants as {
        id: string;
        sku: string | null;
      }[]) {
        const offerCount = randInt(1, 2);
        for (let o = 0; o < offerCount; o++) {
          const jitter = 1 + (rand() * 0.3 - 0.15);
          const tryAmount = Math.max(1, Math.round(basePrice * jitter));
          const sku = `OFFER-${seller.id.slice(-4)}-${variant.sku}-${o + 1}`;
          offers.push({
            seller_id: seller.id,
            created_by: seller.memberId,
            sku,
            variant_id: variant.id,
            shipping_profile_id: seller.shippingProfileId,
            inventory_items: [
              {
                sku,
                stock_levels: [
                  {
                    location_id: seller.stockLocationId,
                    stocked_quantity: 1000000,
                  },
                ],
              },
            ],
            prices: [
              { amount: tryAmount, currency_code: "try" },
            ],
          });
        }
      }
    }
  }

  const { data: existingOffers } = await query.graph({
    entity: "offer",
    fields: ["id", "sku"],
  });
  const existingOfferSkus = new Set((existingOffers || []).map((o: any) => o.sku));
  const offersToCreate = offers.filter((o) => !existingOfferSkus.has(o.sku));

  if (offersToCreate.length > 0) {
    await createOffersWorkflow(container).run({ input: { offers: offersToCreate } });
    logger.info(
      `Finished creating ${offersToCreate.length} offers (${offers.length - offersToCreate.length} already existed).`
    );
  } else {
    logger.info(`All ${offers.length} offers already exist, skipping offer creation.`);
  }
}
