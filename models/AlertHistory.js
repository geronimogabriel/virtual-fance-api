import mongoose from "mongoose";

const AlertHistorySchema = new mongoose.Schema({
  animalId: String,
  geofenceId: String,
  event: String, // "exit" | "enter"
  timestamp: { type: Date, default: Date.now },
});

export default mongoose.model("AlertHistory", AlertHistorySchema);
