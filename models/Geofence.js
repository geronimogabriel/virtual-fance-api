import mongoose from "mongoose";

const GeofenceSchema = new mongoose.Schema({
  name: { type: String, required: true },
  coordinates: [
    {
      latitude: Number,
      longitude: Number,
    },
  ],
  animalIds: [String], 
  alertsEnabled: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
});

export default mongoose.model("Geofence", GeofenceSchema);
