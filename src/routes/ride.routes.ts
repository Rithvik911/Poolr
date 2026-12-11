import { Router } from "express";
import {
  createRideController,
  getRideController,
} from "../controllers/ride.controller";
import { searchRidesController } from "../controllers/ride-search.controller";

import { requireDriver, requireUser } from "../middleware/auth.middleware";

const router = Router();

router.post("/", requireDriver, createRideController);
router.get("/search", requireUser, searchRidesController);
router.get("/:id", requireUser, getRideController);

export default router;
