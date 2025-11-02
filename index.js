import express from "express";
import bodyParser from "body-parser";
import cors from "cors";
import { createServer } from "http";
import { Server } from "socket.io";

const app = express();
const httpServer = createServer(app);

// Configuração do Socket.IO
const io = new Server(httpServer, {
  cors: {
    origin: "*", // ajuste para o domínio do seu app em produção
    methods: ["GET", "POST"],
  },
});

const port = 3000;

// Middlewares
app.use(cors());
app.use(bodyParser.json());

// Banco em memória aprimorado para múltiplos animais
let telemetryData = [];
let animalData = {}; // Organiza por ID do animal
let connectedClients = 0;

// Rota POST do ESP32 - versão aprimorada
app.post("/telemetry", (req, res) => {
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
app.get("/telemetry", (req, res) => {
  const { animalId, limit = 50 } = req.query;

  if (animalId) {
    // Retorna dados de um animal específico
    if (!animalData[animalId]) {
      return res.status(404).json({
        error: "Animal não encontrado",
        availableAnimals: Object.keys(animalData),
      });
    }

    const locations = animalData[animalId].locations.slice(-parseInt(limit));
    res.json({
      success: true,
      animalId,
      locations,
      totalLocations: animalData[animalId].locations.length,
    });
  } else {
    // Retorna histórico geral
    res.json({
      success: true,
      data: telemetryData.slice(-parseInt(limit)),
      totalRecords: telemetryData.length,
      totalAnimals: Object.keys(animalData).length,
    });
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
app.get("/status", (req, res) => {
  const now = Date.now();
  const activeAnimals = Object.keys(animalData).filter(
    (id) => now - animalData[id].lastSeen < 300000
  ).length;

  res.json({
    success: true,
    status: "online",
    connectedClients,
    totalAnimals: Object.keys(animalData).length,
    activeAnimals,
    totalRecords: telemetryData.length,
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
      WebSocket: "Dados em tempo real",
    },
    connectedClients,
    totalAnimals: Object.keys(animalData).length,
  });
});

// Conexão de clientes via WebSocket - versão aprimorada
io.on("connection", (socket) => {
  connectedClients++;
  console.log(
    `🔌 Novo cliente conectado: ${socket.id} - Total: ${connectedClients}`
  );

  // Envia status de conexão
  socket.emit("connection-status", {
    connected: true,
    clientId: socket.id,
    totalAnimals: Object.keys(animalData).length,
    timestamp: new Date().toISOString(),
  });

  // Opcional: envia últimos dados de cada animal quando cliente conectar
  const animalIds = Object.keys(animalData);
  if (animalIds.length > 0) {
    animalIds.forEach((id) => {
      const animal = animalData[id];
      if (animal.locations.length > 0) {
        const lastLocation = animal.locations[animal.locations.length - 1];
        // Envia com um pequeno delay para não sobrecarregar
        setTimeout(() => {
          socket.emit("telemetry", lastLocation);
        }, 100 * animalIds.indexOf(id));
      }
    });
  }

  // Handle de solicitação de histórico
  socket.on("request-history", (data) => {
    try {
      const { animalId, limit = 10 } = data;

      if (animalId && animalData[animalId]) {
        const history = animalData[animalId].locations.slice(-limit);
        socket.emit("history-data", {
          animalId,
          history,
          totalLocations: animalData[animalId].locations.length,
        });
      } else {
        // Envia resumo de todos os animais
        const summary = Object.keys(animalData).map((id) => ({
          id,
          lastLocation:
            animalData[id].locations[animalData[id].locations.length - 1],
          totalLocations: animalData[id].locations.length,
        }));
        socket.emit("animals-summary", summary);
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

  socket.on("error", (error) => {
    console.error("❌ Erro no WebSocket:", error);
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
