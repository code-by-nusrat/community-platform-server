
import { Request, Response } from 'express';
import listingsService from './listings.service.js';




 const getAllListings = async (req: Request, res: Response) => {
    const listings =await listingsService.loadAllListings()
  res.send({data:listings});
};
export default{
    getAllListings
}