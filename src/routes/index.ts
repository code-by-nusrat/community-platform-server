import { Router } from "express";
import { listingsRouter } from "../modules/listings/listings.route.js";

const router = Router()
router.use('/listings',listingsRouter)
export default router;