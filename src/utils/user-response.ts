import type { Types } from "mongoose";
import type { User } from "../models/user.model";

export function toUserResponse(
  user: Pick<User, "name" | "email" | "isDriver"> & { _id: Types.ObjectId },
) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    isDriver: user.isDriver,
  };
}
