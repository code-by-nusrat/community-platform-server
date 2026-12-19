import { ObjectId } from "mongodb";

import { listingsCollection, type IListing, type ListingCondition } from "./listings.model.js";

type CreateListingInput = {
  title: string;
  description: string;
  images: string[];
  price: number;
  categoryId: string;
  condition: ListingCondition;
  location: string;
  sellerId: string;
};

const loadAllListings = async (): Promise<IListing[]> => {
  return fakeListings;
};

const createListing = async (input: CreateListingInput): Promise<IListing> => {
  const now = new Date();
  const doc: Omit<IListing, "_id"> = {
    title: input.title,
    description: input.description,
    images: input.images,
    price: input.price,
    categoryId: input.categoryId,
    condition: input.condition,
    location: input.location,
    sellerId: input.sellerId,
    status: "pending",
    isFeatured: false,
    views: 0,
    createdAt: now,
    updatedAt: now,
  };

  const result = await listingsCollection.insertOne(doc as IListing);
  return { _id: result.insertedId, ...doc };
};

export default {
  loadAllListings,
  createListing,
};


const fakeListings: IListing[] = [
  {
    _id: new ObjectId("676a1b2c3d4e5f6071829301"),
    title: "iPhone 13 Pro",
    description: "Excellent condition, 128GB storage, battery health 90%.",
    images: ["https://example.com/iphone.jpg"],
    price: 55000,
    categoryId: "676a1b2c3d4e5f6071829401",
    condition: "like-new",
    location: "Dhanmondi, Dhaka",
    sellerId: "676a1b2c3d4e5f6071829501",
    status: "active",
    isFeatured: true,
    views: 125,
    createdAt: new Date("2026-12-10T10:00:00.000Z"),
    updatedAt: new Date("2026-12-15T12:00:00.000Z")
  },
  {
    _id: new ObjectId("676a1b2c3d4e5f6071829302"),
    title: "Wooden Study Table",
    description: "Strong wooden study table with drawers, perfect for students.",
    images: ["https://example.com/study-table.jpg"],
    price: 4500,
    categoryId: "676a1b2c3d4e5f6071829402",
    condition: "used",
    location: "Mirpur, Dhaka",
    sellerId: "676a1b2c3d4e5f6071829502",
    status: "approved",
    isFeatured: false,
    views: 78,
    createdAt: new Date("2026-12-11T09:00:00.000Z"),
    updatedAt: new Date("2026-12-11T09:00:00.000Z")
  },
  {
    _id: new ObjectId("676a1b2c3d4e5f6071829303"),
    title: "Samsung Galaxy S24",
    description: "Brand new Samsung Galaxy S24 with original accessories.",
    images: ["https://example.com/samsung-s24.jpg"],
    price: 85000,
    categoryId: "676a1b2c3d4e5f6071829401",
    condition: "new",
    location: "Uttara, Dhaka",
    sellerId: "676a1b2c3d4e5f6071829503",
    status: "pending",
    isFeatured: false,
    views: 12,
    createdAt: new Date("2026-12-12T08:00:00.000Z"),
    updatedAt: new Date("2026-12-12T08:00:00.000Z")
  },
  {
    _id: new ObjectId("676a1b2c3d4e5f6071829304"),
    title: "Mountain Bicycle",
    description: "21-speed mountain bicycle, recently serviced and ready to ride.",
    images: ["https://example.com/bicycle.jpg"],
    price: 12000,
    categoryId: "676a1b2c3d4e5f6071829403",
    condition: "used",
    location: "Mohammadpur, Dhaka",
    sellerId: "676a1b2c3d4e5f6071829504",
    status: "active",
    isFeatured: true,
    views: 210,
    createdAt: new Date("2026-12-08T11:00:00.000Z"),
    updatedAt: new Date("2026-12-14T14:00:00.000Z")
  },
  {
    _id: new ObjectId("676a1b2c3d4e5f6071829305"),
    title: "Dell Latitude Laptop",
    description: "Refurbished Dell Latitude, Core i5, 8GB RAM, 256GB SSD.",
    images: ["https://example.com/dell-laptop.jpg"],
    price: 28000,
    categoryId: "676a1b2c3d4e5f6071829401",
    condition: "refurbished",
    location: "Banani, Dhaka",
    sellerId: "676a1b2c3d4e5f6071829505",
    status: "rejected",
    isFeatured: false,
    views: 45,
    createdAt: new Date("2026-12-09T07:00:00.000Z"),
    updatedAt: new Date("2026-12-13T10:00:00.000Z")
  },
  {
    _id: new ObjectId("676a1b2c3d4e5f6071829306"),
    title: "Office Chair",
    description: "Comfortable ergonomic office chair with adjustable height.",
    images: ["https://example.com/office-chair.jpg"],
    price: 6500,
    categoryId: "676a1b2c3d4e5f6071829402",
    condition: "like-new",
    location: "Gulshan, Dhaka",
    sellerId: "676a1b2c3d4e5f6071829506",
    status: "sold",
    isFeatured: false,
    views: 156,
    createdAt: new Date("2026-12-05T06:00:00.000Z"),
    updatedAt: new Date("2026-12-16T15:00:00.000Z")
  }
];

