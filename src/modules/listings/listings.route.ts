import { Router} from 'express';
import listingsController from './listings.controller.js';


export const listingsRouter = Router();

listingsRouter.get('/',listingsController.getAllListings);

// mount the router on an app
