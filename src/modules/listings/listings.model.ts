import {ObjectId} from 'mongodb'
import { db } from '../../config/db.js';
export type ListingCondition =
  | "new"
  | "like-new"
  | "used"
  | "refurbished";

export type ListingStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "sold"
  | "active";

export interface IListing {
  _id: ObjectId;
  title: string;
  description: string;
  images: string[];
  price: number;
  categoryId: string;
  condition: ListingCondition;
  location: string;
  sellerId: string;
  status: ListingStatus;
  soldOrderId?: string;
  isFeatured: boolean;
  views: number;
  createdAt: Date;
  updatedAt: Date;
}

export const listingsCollection = db.collection<IListing>("listings");
