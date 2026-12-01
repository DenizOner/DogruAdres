import type { ExecArgs } from "@medusajs/framework/types";
import { Modules, toHandle } from "@medusajs/framework/utils";
import {
  approveSellerWorkflow,
  createSellerAccountWorkflow,
  createSellerShippingOptionsWorkflow,
  createSellerStockLocationsWorkflow,
  linkSellerRegionsWorkflow,
} from "@mercurjs/core/workflows";
import {
  createLocationFulfillmentSetWorkflow,
  createServiceZonesWorkflow,
  createShippingProfilesWorkflow,
  linkSalesChannelsToStockLocationWorkflow,
  updateStoresWorkflow,
} from "@medusajs/medusa/core-flows";

export type SeededSeller = {
  id: string;
  name: string;
  memberId: string;
  stockLocationId: string;
  shippingProfileId: string;
};

export async function seedDemoSellers(params: {
  container: ExecArgs["container"];
  query: any;
  link: any;
  logger: any;
  region: { id: string };
  store: { id: string };
  defaultSalesChannel: { id: string }[];
  countries: string[];
  sellerPassword: string;
}): Promise<SeededSeller[]> {
  const {
    container,
    query,
    link,
    logger,
    region,
    store,
    defaultSalesChannel,
    countries,
    sellerPassword,
  } = params;

  const SELLER_CONFIGS = [
    { name: "Sole Society", email: "seller@mercur.dev", first_name: "Demo", last_name: "Seller", city: "İstanbul", country_code: "TR", address_1: "Bağcılar Caddesi 1" },
    { name: "Kickz Corner", email: "kickz@mercur.dev", first_name: "Kai", last_name: "Corner", city: "Ankara", country_code: "TR", address_1: "Kızılay Meydanı 12" },
    { name: "Trailhead Outfitters", email: "trailhead@mercur.dev", first_name: "Tara", last_name: "Head", city: "İzmir", country_code: "TR", address_1: "Kordon Bulvarı 3" },
  ];

  const sellerLogo = (name: string) =>
    `https://api.dicebear.com/9.x/initials/svg?seed=${encodeURIComponent(name)}`;
  const sellerBanner = (name: string) =>
    `https://picsum.photos/seed/${toHandle(name)}/1200/320`;

  const authModuleService = container.resolve(Modules.AUTH);

  let sharedShippingProfileId: string;
  const { data: existingProfiles } = await query.graph({
    entity: "shipping_profile",
    fields: ["id"],
    filters: { name: "Marketplace Shipping" },
  });
  if (existingProfiles[0]) {
    sharedShippingProfileId = existingProfiles[0].id as string;
  } else {
    const {
      result: [createdProfile],
    } = await createShippingProfilesWorkflow(container).run({
      input: { data: [{ name: "Marketplace Shipping", type: "default" }] },
    });
    sharedShippingProfileId = createdProfile.id;
  }

  const sellers: SeededSeller[] = [];

  for (const [index, sellerConfig] of SELLER_CONFIGS.entries()) {
    logger.info(`Checking/seeding seller "${sellerConfig.name}"...`);

    const { data: existingSellerList } = await query.graph({
      entity: "seller",
      fields: ["id"],
      filters: { email: sellerConfig.email },
    });

    let sellerId: string;
    let memberId: string;

    if (existingSellerList && existingSellerList.length > 0 && existingSellerList[0]?.id) {
      sellerId = existingSellerList[0].id as string;
      const { data: members } = await query.graph({
        entity: "member",
        fields: ["id"],
        filters: { email: sellerConfig.email },
      });
      memberId = members[0]?.id as string;
      logger.info(`Seller "${sellerConfig.name}" already exists (${sellerId}), reusing.`);
    } else {
      let authIdentityId: string;
      const registerResponse = await authModuleService.register("emailpass", {
        body: { email: sellerConfig.email, password: sellerPassword },
      });

      if (registerResponse.success && registerResponse.authIdentity) {
        authIdentityId = registerResponse.authIdentity.id;
      } else {
        const [providerIdentity] =
          await authModuleService.listProviderIdentities({
            entity_id: sellerConfig.email,
            provider: "emailpass",
          });
        authIdentityId = providerIdentity.auth_identity_id!;
      }

      const { result: seller } = await createSellerAccountWorkflow(
        container
      ).run({
        input: {
          auth_identity_id: authIdentityId,
          member_email: sellerConfig.email,
          first_name: sellerConfig.first_name,
          last_name: sellerConfig.last_name,
          seller: {
            name: sellerConfig.name,
            email: sellerConfig.email,
            currency_code: "eur",
            description: `${sellerConfig.name} — a demo marketplace footwear seller.`,
            logo: sellerLogo(sellerConfig.name),
            banner: sellerBanner(sellerConfig.name),
          },
        },
      });
      sellerId = seller.id;

      await approveSellerWorkflow(container).run({
        input: { seller_id: sellerId },
      });

      const { data: members } = await query.graph({
        entity: "member",
        fields: ["id"],
        filters: { email: sellerConfig.email },
      });
      memberId = members[0].id;
    }

    const { data: demoRegionLinks } = await query.graph({
      entity: "region_seller",
      fields: ["seller_id", "region_id"],
      filters: { seller_id: sellerId, region_id: region.id },
    });
    if (
      demoRegionLinks.length > 1 ||
      demoRegionLinks.some(
        (row: any) => row.seller_id !== sellerId || row.region_id !== region.id
      )
    ) {
      throw new Error("Demo seller has an inconsistent native region link");
    }
    if (!demoRegionLinks.length) {
      await linkSellerRegionsWorkflow(container).run({
        input: { add: [{ seller_id: sellerId, region_id: region.id }] },
      });
    }

    const { data: existingStockLocations } = await query.graph({
      entity: "stock_location",
      fields: ["id", "fulfillment_sets.id"],
      filters: { name: `${sellerConfig.name} Warehouse` },
    });

    let stockLocationId: string;
    let fulfillmentSetId: string | undefined;

    if (existingStockLocations && existingStockLocations.length > 0) {
      stockLocationId = existingStockLocations[0].id as string;
      fulfillmentSetId = existingStockLocations[0]?.fulfillment_sets?.[0]?.id;
    } else {
      const { result: stockLocations } =
        await createSellerStockLocationsWorkflow(container).run({
          input: {
            seller_id: sellerId,
            locations: [
              {
                name: `${sellerConfig.name} Warehouse`,
                address: {
                  city: sellerConfig.city,
                  country_code: sellerConfig.country_code,
                  address_1: sellerConfig.address_1,
                },
              },
            ],
          },
        });
      stockLocationId = stockLocations[0].id;

      try {
        await link.create({
          [Modules.STOCK_LOCATION]: { stock_location_id: stockLocationId },
          [Modules.FULFILLMENT]: { fulfillment_provider_id: "manual_manual" },
        });
      } catch {
        // Link may already exist on rerun
      }

      try {
        await linkSalesChannelsToStockLocationWorkflow(container).run({
          input: {
            id: stockLocationId,
            add: [defaultSalesChannel[0].id],
          },
        });
      } catch {
        // Link may already exist on rerun
      }

      if (index === 0) {
        await updateStoresWorkflow(container).run({
          input: {
            selector: { id: store.id },
            update: {
              default_location_id: stockLocationId,
            },
          },
        });
      }

      await createLocationFulfillmentSetWorkflow(container).run({
        input: {
          location_id: stockLocationId,
          fulfillment_set_data: {
            name: `${sellerConfig.name} delivery`,
            type: "shipping",
          },
        },
      });

      const {
        data: [locationWithSet],
      } = await query.graph({
        entity: "stock_location",
        fields: ["id", "fulfillment_sets.id"],
        filters: { id: stockLocationId },
      });
      fulfillmentSetId = locationWithSet?.fulfillment_sets?.[0]?.id;
    }

    if (!fulfillmentSetId) {
      throw new Error(
        `Fulfillment set was not created for seller "${sellerConfig.name}"`
      );
    }

    const { data: existingServiceZones } = await query.graph({
      entity: "service_zone",
      fields: ["id"],
      filters: { fulfillment_set_id: fulfillmentSetId, name: `${sellerConfig.name} Türkiye` },
    });

    let serviceZoneId: string;
    if (existingServiceZones && existingServiceZones.length > 0) {
      serviceZoneId = existingServiceZones[0].id as string;
    } else {
      const { result: serviceZones } = await createServiceZonesWorkflow(
        container
      ).run({
        input: {
          data: [
            {
              fulfillment_set_id: fulfillmentSetId,
              name: `${sellerConfig.name} Türkiye`,
              geo_zones: countries.map((country_code) => ({
                country_code,
                type: "country" as const,
              })),
            },
          ],
        },
      });
      serviceZoneId = serviceZones[0].id;
    }

    const shippingProfileId = sharedShippingProfileId;

    const { data: existingShippingOptions } = await query.graph({
      entity: "shipping_option",
      fields: ["id", "name"],
      filters: { service_zone_id: serviceZoneId },
    });
    const existingOptionNames = new Set((existingShippingOptions || []).map((o: any) => o.name));

    const shippingOptionsToCreate: any[] = [];
    if (!existingOptionNames.has("Standard Shipping")) {
      shippingOptionsToCreate.push({
        name: "Standard Shipping",
        price_type: "flat",
        provider_id: "manual_manual",
        service_zone_id: serviceZoneId,
        shipping_profile_id: shippingProfileId,
        type: {
          label: "Standard",
          description: "Ship in 2-3 days.",
          code: "standard",
        },
        prices: [
          { currency_code: "try", amount: 300 },
          { region_id: region.id, amount: 300 },
        ],
        rules: [
          { attribute: "enabled_in_store", value: "true", operator: "eq" },
          { attribute: "is_return", value: "false", operator: "eq" },
        ],
      });
    }
    if (!existingOptionNames.has("Express Shipping")) {
      shippingOptionsToCreate.push({
        name: "Express Shipping",
        price_type: "flat",
        provider_id: "manual_manual",
        service_zone_id: serviceZoneId,
        shipping_profile_id: shippingProfileId,
        type: {
          label: "Express",
          description: "Ship in 24 hours.",
          code: "express",
        },
        prices: [
          { currency_code: "try", amount: 300 },
          { region_id: region.id, amount: 300 },
        ],
        rules: [
          { attribute: "enabled_in_store", value: "true", operator: "eq" },
          { attribute: "is_return", value: "false", operator: "eq" },
        ],
      });
    }

    if (shippingOptionsToCreate.length > 0) {
      await createSellerShippingOptionsWorkflow(container).run({
        input: {
          seller_id: sellerId,
          shipping_options: shippingOptionsToCreate,
        },
      });
    }

    sellers.push({
      id: sellerId,
      name: sellerConfig.name,
      memberId,
      stockLocationId,
      shippingProfileId,
    });
    logger.info(`Finished checking/seeding seller "${sellerConfig.name}".`);
  }

  logger.info(`Finished seeding ${sellers.length} sellers.`);
  return sellers;
}
