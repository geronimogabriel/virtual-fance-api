import express from "express";
import bodyParser from "body-parser";
import cors from "cors";
import { createServer } from "http";
import { Server } from "socket.io";
import mongoose from "mongoose";
import dotenv from "dotenv";
import Geofence from "./models/Geofence.js";
import AlertHistory from "./models/AlertHistory.js";
import { pointInPolygon } from "./utils/geofence.js";
import {sendPushNotification} from "./notification.js";

dotenv.config();

const app = express();
const httpServer = createServer(app);

const GEOFENCE_COOLDOWN_MS = 30 * 1000; // 30s
let geofenceCooldown = {}; // evitar spam: chave = "animalId_geofenceId"

// Configuração do Socket.IO
const io = new Server(httpServer, {
  cors: {
    origin: "*", // ajuste para o domínio do seu app em produção
    methods: ["GET", "POST"],
  },
});

// Conexão com MongoDB
mongoose
  .connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 5000 })
  .then(() => console.log("📦 MongoDB conectado"))
  .catch((err) => console.error("❌ Erro ao conectar MongoDB:", err));

const port = 3000;

// Schema Mongoose
const TelemetrySchema = new mongoose.Schema({
  id: String,
  lat: Number,
  lon: Number,
  spd: Number,
  bat: Number,
  timestamp: Date,
  receivedAt: Number,
});

const Telemetry = mongoose.model("Telemetry", TelemetrySchema);

// Middlewares
app.use(cors());
app.use(bodyParser.json());

// Banco em memória aprimorado para múltiplos animais
let telemetryData = [];
let animalData = {}; // Organiza por ID do animal
let connectedClients = 0;

async function processGeofencing(animalId, entry) {
  const geofences = await Geofence.find({ alertsEnabled: true });

  for (const geofence of geofences) {
    if (!geofence.animalIds.includes(animalId)) continue;

    const point = {
      latitude: entry.lat,
      longitude: entry.lon,
    };

    const isInside = pointInPolygon(point, geofence.coordinates);

    const key = `${animalId}_${geofence._id}`;
    const now = Date.now();
    const last = geofenceCooldown[key] || 0;

    if (now - last < GEOFENCE_COOLDOWN_MS) continue; // cooldown

    const previousStatus = geofenceCooldown[key + "_status"] || "inside";

    // --- saiu da área ---
    if (!isInside && previousStatus !== "outside") {
      geofenceCooldown[key] = now;
      geofenceCooldown[key + "_status"] = "outside";

      await AlertHistory.create({
        animalId,
        geofenceId: geofence._id,
        event: "exit",
      });

      await sendPushNotification(
        process.env.EXPO_PUSH_TOKEN,
        `🚨 Animal ${animalId} saiu da área "${geofence.name}"`
      );

      console.log(`BACKEND — Animal ${animalId} saiu da área ${geofence.name}`);
    }

    // --- voltou para área ---
    if (isInside && previousStatus !== "inside") {
      geofenceCooldown[key] = now;
      geofenceCooldown[key + "_status"] = "inside";

      await AlertHistory.create({
        animalId,
        geofenceId: geofence._id,
        event: "enter",
      });

      await sendPushNotification(
        process.env.EXPO_PUSH_TOKEN,
        `✅ Animal ${animalId} voltou para a área "${geofence.name}"`
      );

      console.log(`BACKEND — Animal ${animalId} voltou à área ${geofence.name}`);
    }
  }
}


// Rota POST do ESP32 - versão aprimorada
app.post("/telemetry", async (req, res) => {
  try {
    const { id, lat, lon, spd, bat } = req.body;

    // Validação básica
    if (!id || lat === undefined || lon === undefined) {
      return res
        .status(400)
        .json({ error: "Campos obrigatórios: id, lat, lon" });
    }

    // Converte e valida dados
    const entry = {
      id: String(id),
      lat: parseFloat(lat),
      lon: parseFloat(lon),
      spd: spd !== undefined ? parseFloat(spd) : 0,
      bat: bat !== undefined ? parseInt(bat) : null,
      timestamp: new Date().toISOString(),
      receivedAt: Date.now(),
    };

    // Validação numérica
    if (isNaN(entry.lat) || isNaN(entry.lon) || isNaN(entry.spd)) {
      return res
        .status(400)
        .json({ error: "Valores de lat, lon ou spd inválidos" });
    }

    // Salva no MongoDB
    await Telemetry.create(entry);

    // Armazena no histórico geral
    telemetryData.push(entry);

    // Mantém apenas os últimos 1000 registros para performance
    if (telemetryData.length > 1000) {
      telemetryData = telemetryData.slice(-1000);
    }

    // Organiza por animal
    if (!animalData[id]) {
      animalData[id] = {
        id,
        locations: [],
        lastSeen: null,
        totalUpdates: 0,
      };
    }

    // Adiciona nova localização para o animal
    animalData[id].locations.push(entry);

    // se o app está fechado → use geofencing backend
    if (connectedClients === 0) {
      await processGeofencing(id, entry);
    }

    animalData[id].totalUpdates++;
    animalData[id].lastSeen = Date.now();


    // Mantém apenas as últimas 100 localizações por animal
    if (animalData[id].locations.length > 100) {
      animalData[id].locations = animalData[id].locations.slice(-100);
    }

    console.log(
      `📡 Telemetria - Animal ${id}: (${lat}, ${lon}) - Vel: ${entry.spd} km/h - Bat: ${entry.bat}% - ${connectedClients} cliente(s)`
    );

    // 🔥 Envia para todos clientes conectados via WebSocket
    io.emit("telemetry", entry);

    res.status(200).json({
      success: true,
      message: "Dados recebidos com sucesso!",
      clientsNotified: connectedClients,
      animalId: id,
      totalAnimals: Object.keys(animalData).length,
    });
  } catch (error) {
    console.error("❌ Erro ao processar telemetria:", error);
    res.status(500).json({
      error: "Erro interno do servidor",
      details: error.message,
    });
  }
});

// Endpoint GET para histórico (mantido para compatibilidade)
app.get("/telemetry", async (req, res) => {
  try {
    const { animalId, limit = 50 } = req.query;

    if (animalId) {
      const locations = await Telemetry.find({ id: animalId })
        .sort({ timestamp: -1 })
        .limit(parseInt(limit));

      return res.json({
        success: true,
        animalId,
        locations: locations.reverse(),
        totalLocations: locations.length,
      });
    }

    const data = await Telemetry.find({})
      .sort({ timestamp: -1 })
      .limit(parseInt(limit));

    res.json({
      success: true,
      data: data.reverse(),
      totalRecords: data.length,
      totalAnimals: Object.keys(animalData).length,
    });
  } catch (error) {
    res.status(500).json({ error: "Erro ao buscar histórico" });
  }
});

// Endpoint para listar todos os animais ativos
app.get("/animals", (req, res) => {
  try {
    const now = Date.now();
    const animals = Object.keys(animalData).map((id) => {
      const animal = animalData[id];
      const lastLocation = animal.locations[animal.locations.length - 1];
      const timeSinceLastUpdate = now - animal.lastSeen;

      return {
        id,
        isActive: timeSinceLastUpdate < 300000, // 5 minutos
        lastLocation,
        totalUpdates: animal.totalUpdates,
        lastSeen: animal.lastSeen,
        timeSinceLastUpdate,
        totalStoredLocations: animal.locations.length,
      };
    });

    res.json({
      success: true,
      animals,
      totalAnimals: animals.length,
      activeAnimals: animals.filter((a) => a.isActive).length,
    });
  } catch (error) {
    console.error("❌ Erro ao listar animais:", error);
    res.status(500).json({
      error: "Erro interno do servidor",
      details: error.message,
    });
  }
});

// Endpoint de status da API
app.get("/status", async (req, res) => {
  const totalRecords = await Telemetry.countDocuments();

  res.json({
    success: true,
    status: "online",
    connectedClients,
    totalAnimals: Object.keys(animalData).length,
    totalRecords,
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
    memoryUsage: process.memoryUsage(),
  });
});

// Rota raiz com informações básicas
app.get("/", (req, res) => {
  res.json({
    message: "🚀 API de Rastreamento Animal",
    version: "1.0.0",
    endpoints: {
      "POST /telemetry": "Recebe dados do ESP32",
      "GET /telemetry": "Histórico geral ou por animal (?animalId=X&limit=N)",
      "GET /animals": "Lista todos os animais",
      "GET /status": "Status da API",
      "GET /geofences": "Gerenciamento de cercas virtuais",
      "GET /alerts": "Histórico de alertas de geofence",
      WebSocket: "Dados em tempo real",
    },
    connectedClients,
    totalAnimals: Object.keys(animalData).length,
  });
});

// Listar todas as geofences
app.get("/geofences", async (req, res) => {
  try {
    const geofences = await Geofence.find({});
    res.json({
      success: true,
      geofences,
      total: geofences.length,
    });
  } catch (error) {
    console.error("❌ Erro ao listar geofences:", error);
    res.status(500).json({
      error: "Erro ao listar cercas virtuais",
      details: error.message,
    });
  }
});

// Criar nova geofence
app.post("/geofences", async (req, res) => {
  try {
    const { name, coordinates, animalIds, alertsEnabled } = req.body;

    // Validação
    if (!name || !coordinates || !Array.isArray(coordinates)) {
      return res.status(400).json({
        error: "Campos obrigatórios: name, coordinates (array)",
      });
    }

    if (coordinates.length < 3) {
      return res.status(400).json({
        error: "Uma cerca virtual precisa de pelo menos 3 pontos",
      });
    }

    // Criar geofence
    const geofence = await Geofence.create({
      name,
      coordinates,
      animalIds: animalIds || [],
      alertsEnabled: alertsEnabled !== false, // default true
    });

    console.log(`✅ Geofence criada: ${name} (${coordinates.length} pontos)`);

    res.status(201).json({
      success: true,
      message: "Cerca virtual criada com sucesso",
      geofence,
    });
  } catch (error) {
    console.error("❌ Erro ao criar geofence:", error);
    res.status(500).json({
      error: "Erro ao criar cerca virtual",
      details: error.message,
    });
  }
});

// Atualizar geofence
app.put("/geofences/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { name, coordinates, animalIds, alertsEnabled } = req.body;

    const geofence = await Geofence.findByIdAndUpdate(
      id,
      { name, coordinates, animalIds, alertsEnabled },
      { new: true, runValidators: true }
    );

    if (!geofence) {
      return res.status(404).json({
        error: "Cerca virtual não encontrada",
      });
    }

    console.log(`✏️ Geofence atualizada: ${geofence.name}`);

    res.json({
      success: true,
      message: "Cerca virtual atualizada com sucesso",
      geofence,
    });
  } catch (error) {
    console.error("❌ Erro ao atualizar geofence:", error);
    res.status(500).json({
      error: "Erro ao atualizar cerca virtual",
      details: error.message,
    });
  }
});

// Remover geofence
app.delete("/geofences/:id", async (req, res) => {
  try {
    const { id } = req.params;

    const geofence = await Geofence.findByIdAndDelete(id);

    if (!geofence) {
      return res.status(404).json({
        error: "Cerca virtual não encontrada",
      });
    }

    console.log(`🗑️ Geofence removida: ${geofence.name}`);

    res.json({
      success: true,
      message: "Cerca virtual removida com sucesso",
      geofence,
    });
  } catch (error) {
    console.error("❌ Erro ao remover geofence:", error);
    res.status(500).json({
      error: "Erro ao remover cerca virtual",
      details: error.message,
    });
  }
});

// Buscar histórico de alertas
app.get("/alerts", async (req, res) => {
  try {
    const { animalId, geofenceId, limit = 50 } = req.query;

    const filter = {};
    if (animalId) filter.animalId = animalId;
    if (geofenceId) filter.geofenceId = geofenceId;

    const alerts = await AlertHistory.find(filter)
      .sort({ timestamp: -1 })
      .limit(parseInt(limit))
      .populate("geofenceId");

    res.json({
      success: true,
      alerts,
      total: alerts.length,
    });
  } catch (error) {
    console.error("❌ Erro ao buscar alertas:", error);
    res.status(500).json({
      error: "Erro ao buscar histórico de alertas",
      details: error.message,
    });
  }
});

// Conexão de clientes via WebSocket - versão aprimorada
io.on("connection", (socket) => {
  connectedClients++;
  console.log(
    `🔌 Novo cliente conectado: ${socket.id} - Total: ${connectedClients}`
  );

  socket.emit("connection-status", {
    connected: true,
    clientId: socket.id,
    totalAnimals: Object.keys(animalData).length,
    timestamp: new Date().toISOString(),
  });

  const animalIds = Object.keys(animalData);
  if (animalIds.length > 0) {
    animalIds.forEach((id) => {
      const animal = animalData[id];
      if (animal.locations.length > 0) {
        const lastLocation = animal.locations[animal.locations.length - 1];
        setTimeout(() => {
          socket.emit("telemetry", lastLocation);
        }, 100 * animalIds.indexOf(id));
      }
    });
  }

  socket.on("request-history", async (data) => {
    try {
      const { animalId, limit = 10 } = data;

      if (animalId && animalData[animalId]) {
        const history = await Telemetry.find({ id: animalId })
          .sort({ timestamp: -1 })
          .limit(limit);

        socket.emit("history-data", {
          animalId,
          history: history.reverse(),
          totalLocations: history.length,
        });
      }
    } catch (error) {
      socket.emit("error", { message: "Erro ao buscar histórico" });
    }
  });

  socket.on("disconnect", () => {
    connectedClients--;
    console.log(
      `❌ Cliente desconectado: ${socket.id} - Total: ${connectedClients}`
    );
  });
});

// Tratamento de erros
process.on("uncaughtException", (error) => {
  console.error("❌ Erro não capturado:", error);
});

process.on("unhandledRejection", (reason, promise) => {
  console.error("❌ Promise rejeitada:", reason);
});

// Inicia servidor HTTP + WS
httpServer
  .listen(port, () => {
    console.log(`🚀 API + WebSocket rodando em http://localhost:${port}`);
    console.log(`📊 Monitoramento: http://localhost:${port}/status`);
    console.log(`🐂 Animais: http://localhost:${port}/animals`);
    console.log(`⚡ WebSocket pronto para conexões`);
  })
  .on("error", (error) => {
    if (error.code === "EADDRINUSE") {
      console.error(
        `❌ Porta ${port} já está em uso. Tente uma porta diferente.`
      );
    } else {
      console.error("❌ Erro ao iniciar servidor:", error);
    }
  });

export default app;
