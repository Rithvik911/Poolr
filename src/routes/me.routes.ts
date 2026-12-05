import { Router } from "express";
import { getMeController } from "../controllers/auth.controller";
import { listOwnRidesController } from "../controllers/ride.controller";
import { requireUser } from "../middleware/auth.middleware";

const router = Router();

router.get("/", requireUser, getMeController);
router.get("/rides", requireUser, listOwnRidesController);

export default router;
