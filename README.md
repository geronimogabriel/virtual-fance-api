# 🌐 Cerca Virtual – API Backend (Node.js + MongoDB + WebSockets + Expo Push)

Esta API recebe dados de telemetria dos dispositivos ESP32, armazena no MongoDB, gerencia cercas virtuais, e envia alertas em tempo real para o aplicativo móvel — mesmo quando o app está em segundo plano, usando Expo Push Notifications.

---

## 🔧 Tecnologias Utilizadas

- Node.js + Express

- MongoDB + Mongoose

- Docker + Docker Compose

- WebSocket (ws)

- Expo Push Notifications

- Dotenv

- CORS

## 📡 Arquitetura Backend

```bash
ESP32 → HTTP POST /telemetry
                   ↓
                Backend
   ┌─────────────────────────────────────────┐
   │ Salva Telemetria no MongoDB             │
   │ Calcula geofencing                      │
   │ Se app está aberto → WebSocket          │
   │ Se app está fechado → Expo Push         │
   └─────────────────────────────────────────┘
                         ↓
                 Aplicativo Mobile
```

---

## 📂 Estrutura do Projeto

```bash
/app
 ├── index.js                  # entrypoint
 ├── websocket.js
 ├── notification.js           # envio de push via Expo
 ├── controllers
 │     ├── telemetryController.js
 │     └── geofenceController.js
 ├── models
 │     ├── Telemetry.js
 │     ├── Geofence.js
 │     └── UserToken.js        # token push por usuário
 ├── utils
 │     └── geofenceCheck.js
 ├── database
 │     └── mongo.js
 └── .env
```

---

## 🚀 Como Executar

### 1️⃣ Clonar o projeto

```bash
git clone https://github.com/usuario/cerca-virtual-api
cd cerca-virtual-api
```

### 2️⃣ Configurar Docker

```bash
docker-compose up --build
```

### 3️⃣ Criar arquivo .env

```bash
PORT=3000
MONGO_URI=mongodb://mongo:27017/cerca-virtual
EXPO_PROJECT_ID=SEU_PROJECT_ID_DO_EXPO
```

---

## 🔌 Endpoints Principais

📍 POST /telemetry

Recebe telemetria do ESP32.

Exemplo:

```json
{
  "id": "esp32-01",
  "lat": -23.55,
  "lon": -46.63,
  "spd": 2.1,
  "bat": 95
}
```

O que o backend faz:

- ✔ salva no MongoDB
- ✔ envia para o app via WebSocket (se aberto)
- ✔ aplica geofencing
- ✔ envia expo push se app estiver em segundo plano

---

## 📍 POST /geofences

Cria uma cerca virtual.

```json
{
  "name": "Pátio",
  "coordinates": [
    { "lat": -23.551, "lon": -46.632 },
    { "lat": -23.552, "lon": -46.633 },
    { "lat": -23.553, "lon": -46.631 }
  ],
  "radius": 150,
  "deviceId": "esp32-01"
}
```

---

## 📍 GET /geofences/:deviceId

Retorna todas as cercas de um dispositivo.

## 📍 POST /register-token

Salva o Expo Push Token do usuário.

Exemplo:

```json
{
  "userId": "123",
  "expoPushToken": "ExponentPushToken[xxxxxxxxxxx]"
}
```

---

## 🔔 Envio de Notificações Push (Expo)

O backend usa Expo Server SDK:

```js
sendPushNotification(token, {
  title: "Alerta de Cerca Virtual",
  body: "O dispositivo saiu da área segura!"
});
```

---

## 🛰️ WebSocket

Se o app estiver aberto, ele recebe:

```json
{
  "type": "telemetry",
  "id": "esp32-01",
  "lat": -23.55,
  "lon": -46.63,
  "spd": 2.1
}
```

## ❗ Geofencing

O geofencing é executado no app, porém salva as coordenadas no mongo, para caso o app esteja offline / segundo plano, seja possível enviar a notificação.

- ✔ se dentro da cerca → OK
- ✔ se saiu → WebSocket (app aberto)

- Expo Push (app fechado)

---

## 🐳 Docker (API + MongoDB)

Seu docker-compose.yml:

version: "3.9"

services:
  api:
    build: .
    container_name: cerca_virtual_api
    restart: always
    ports:
      - "3000:3000"
    environment:
      - MONGO_URI=mongodb://mongo:27017/cerca-virtual
    depends_on:
      - mongo

  mongo:
    image: mongo:6
    restart: always
    container_name: mongo_cerca_virtual
    volumes:
      - mongo_data:/data/db
    ports:
      - "27017:27017"

  mongo-express:
    image: mongo-express
    restart: always
    container_name: mongo_dashboard
    ports:
      - "8081:8081"
    environment:
      - ME_CONFIG_MONGODB_SERVER=mongo
      - ME_CONFIG_MONGODB_PORT=27017
      - ME_CONFIG_BASICAUTH_USERNAME=admin
      - ME_CONFIG_BASICAUTH_PASSWORD=admin

volumes:
  mongo_data:
