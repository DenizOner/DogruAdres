import {
  createWorkflow,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { updateStoresStep } from "@medusajs/medusa/core-flows";

// Demo catalog with fictional brands and generic product names. Titles, brands,
// and colorways are invented for a trademark-safe marketplace demo — they do not
// reference any real brand or protected product design. Product images are generic
// AI-generated renders hosted from /static via the jsDelivr GitHub CDN (main branch).
export type SeedCatalogItem = {
  title: string;
  brand: string;
  colorway: string;
  category: "Sandals" | "Sneakers" | "Boots" | "Sport" | "Accessories";
  price: number;
  footwear: boolean;
  description: string;
  images: string[];
};

export const seedCatalog: SeedCatalogItem[] = [
  {
    title: "Meridian Twin-Strap Buckle Sandal",
    brand: "Meridian",
    colorway: "Black - Regular/Wide",
    price: 155,
    images: [
      "https://cdn.jsdelivr.net/gh/mercurjs/mercur@main/static/meridian-twin-strap-buckle-sandal-1.png",
    ],
    category: "Sandals",
    footwear: true,
    description: "Meridian Twin-Strap Buckle Sandal in Black - Regular/Wide.",
  },
  {
    title: "Meridian Twin-Strap Sandal",
    brand: "Meridian",
    colorway: "Pearl White - Narrow",
    price: 125,
    images: [
      "https://cdn.jsdelivr.net/gh/mercurjs/mercur@main/static/meridian-twin-strap-sandal-1.png",
    ],
    category: "Sandals",
    footwear: true,
    description: "Meridian Twin-Strap Sandal in Pearl White - Narrow.",
  },
  {
    title: "Meridian Clog Slide",
    brand: "Meridian",
    colorway: "Anthracite",
    price: 232,
    images: [
      "https://cdn.jsdelivr.net/gh/mercurjs/mercur@main/static/meridian-clog-slide-1.png",
    ],
    category: "Sandals",
    footwear: true,
    description: "Meridian Clog Slide in Anthracite.",
  },
  {
    title: "Cloudpeak Golden Slide",
    brand: "Cloudpeak",
    colorway: "Dark Sand",
    price: 72,
    images: [
      "https://cdn.jsdelivr.net/gh/mercurjs/mercur@main/static/cloudpeak-golden-slide-1.png",
    ],
    category: "Sandals",
    footwear: true,
    description: "Cloudpeak Golden Slide in Dark Sand.",
  },
  {
    title: "Meridian Wire Buckle Clog",
    brand: "Meridian",
    colorway: "Vintage Wood Roast",
    price: 226,
    images: [
      "https://cdn.jsdelivr.net/gh/mercurjs/mercur@main/static/meridian-wire-buckle-clog-1.png",
    ],
    category: "Sandals",
    footwear: true,
    description: "Meridian Wire Buckle Clog in Vintage Wood Roast.",
  },
  {
    title: "Cloudpeak Golden Sandal",
    brand: "Cloudpeak",
    colorway: "Bay Fog",
    price: 78,
    images: [
      "https://cdn.jsdelivr.net/gh/mercurjs/mercur@main/static/cloudpeak-golden-sandal-1.png",
    ],
    category: "Sandals",
    footwear: true,
    description: "Cloudpeak Golden Sandal in Bay Fog.",
  },
  {
    title: "Apex Pool Slides",
    brand: "Apex",
    colorway: "Black",
    price: 47,
    images: [
      "https://cdn.jsdelivr.net/gh/mercurjs/mercur@main/static/apex-pool-slides-1.png",
      "https://cdn.jsdelivr.net/gh/mercurjs/mercur@main/static/apex-pool-slides-2.png",
      "https://cdn.jsdelivr.net/gh/mercurjs/mercur@main/static/apex-pool-slides-3.png",
    ],
    category: "Sandals",
    footwear: true,
    description: "Apex Pool Slides in Black.",
  },
  {
    title: "Strive Mule Slides",
    brand: "Strive",
    colorway: "Core Black Gum",
    price: 106,
    images: [
      "https://cdn.jsdelivr.net/gh/mercurjs/mercur@main/static/strive-mule-slides-1.png",
    ],
    category: "Sandals",
    footwear: true,
    description: "Strive Mule Slides in Core Black Gum.",
  },
  {
    title: "Nimbus Classic Clog",
    brand: "Nimbus",
    colorway: "Pond",
    price: 60,
    images: [
      "https://cdn.jsdelivr.net/gh/mercurjs/mercur@main/static/nimbus-classic-clog-1.png",
    ],
    category: "Sandals",
    footwear: true,
    description: "Nimbus Classic Clog in Pond.",
  },
  {
    title: "Cloudpeak Starlet Sandal",
    brand: "Cloudpeak",
    colorway: "Sand",
    price: 83,
    images: [
      "https://cdn.jsdelivr.net/gh/mercurjs/mercur@main/static/cloudpeak-starlet-sandal-1.png",
    ],
    category: "Sandals",
    footwear: true,
    description: "Cloudpeak Starlet Sandal in Sand.",
  },
  {
    title: "Cityline Canvas High Top",
    brand: "Cityline",
    colorway: "Black Denim",
    price: 82,
    images: [
      "https://cdn.jsdelivr.net/gh/mercurjs/mercur@main/static/cityline-canvas-high-top-1.png",
    ],
    category: "Sneakers",
    footwear: true,
    description: "Cityline Canvas High Top in Black Denim.",
  },
  {
    title: "Vantage 204 Runner",
    brand: "Vantage",
    colorway: "Beige Brown",
    price: 95,
    images: [
      "https://cdn.jsdelivr.net/gh/mercurjs/mercur@main/static/vantage-204-runner-1.png",
    ],
    category: "Sneakers",
    footwear: true,
    description: "Vantage 204 Runner in Beige Brown.",
  },
];

export const updateStoreCurrencies = createWorkflow(
  "update-store-currencies",
  (input: {
    supported_currencies: { currency_code: string; is_default?: boolean }[];
    store_id: string;
  }) => {
    const normalizedInput = transform({ input }, (data) => {
      return {
        selector: { id: data.input.store_id },
        update: {
          supported_currencies: data.input.supported_currencies.map(
            (currency) => {
              return {
                currency_code: currency.currency_code,
                is_default: currency.is_default ?? false,
              };
            }
          ),
        },
      };
    });

    const stores = updateStoresStep(normalizedInput);

    return new WorkflowResponse(stores);
  }
);

