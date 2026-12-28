# Cerca Virtual: API

API que recebe a posição de animais rastreados por GPS, guarda o histórico e avisa quando um deles sai da área definida.

Faz parte do meu TCC na UNIP (2025), desenvolvido individualmente em três partes: **API** (este repositório), [aplicativo](https://github.com/geronimogabriel/virtual-fance-app) e [firmware](https://github.com/geronimogabriel/virtual-fance-firmware).

**Tecnologias:** Node.js, Express, MongoDB (Mongoose), Socket.IO, Expo Push Notifications, Docker

## Como funciona

```mermaid
flowchart TD
    A["ESP32 envia a posição<br/>POST /telemetry"] --> B["Valida e salva no MongoDB"]
    B --> E["Envia a posição por Socket.IO"]
    B --> C{"Há algum app<br/>conectado?"}
    C -->|"Sim"| D["O próprio app<br/>verifica as cercas"]
    C -->|"Não"| F["A API verifica as cercas"]
    F --> G["Se o animal saiu ou voltou:<br/>registra o alerta e envia push"]
```

- **Cerca em qualquer formato:** cada área é um polígono de 3 ou mais pontos. O algoritmo *ray casting* decide se o animal está dentro dela.
- **Sem excesso de avisos:** cada par de animal e cerca espera 30 segundos entre um alerta e outro.

## Como rodar

Com Docker, o MongoDB já sobe junto:

```bash
git clone https://github.com/geronimogabriel/virtual-fance-api.git
cd virtual-fance-api
docker compose up --build
```

A API fica em `http://localhost:3000`.

Sem Docker, você precisa do Node.js 20.19 ou mais recente e de um MongoDB em execução:

```bash
npm install
npm start
```

### Variáveis de ambiente

Crie um arquivo `.env` na raiz:

| Variável | Para que serve |
|---|---|
| `MONGO_URI` | Endereço do MongoDB. No Docker, já vem definido |
| `EXPO_PUSH_TOKEN` | Token do celular que recebe os alertas. O app mostra esse token no console ao abrir |

## Rotas

| Método | Rota | O que faz |
|---|---|---|
| `POST` | `/telemetry` | Recebe a posição enviada pelo dispositivo |
| `GET` | `/telemetry` | Histórico de posições. Filtros: `animalId`, `limit` |
| `GET` | `/animals` | Animais vistos desde que a API iniciou |
| `GET` | `/geofences` | Lista as cercas |
| `POST` | `/geofences` | Cria uma cerca |
| `PUT` | `/geofences/:id` | Atualiza uma cerca |
| `DELETE` | `/geofences/:id` | Remove uma cerca |
| `GET` | `/alerts` | Histórico de alertas. Filtros: `animalId`, `geofenceId`, `limit` |
| `GET` | `/status` | Situação da API |

### Teste sem o dispositivo

Crie uma cerca:

```bash
curl -X POST http://localhost:3000/geofences \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Pasto Norte",
    "animalIds": ["esp32-01"],
    "coordinates": [
      { "latitude": -22.560, "longitude": -47.410 },
      { "latitude": -22.560, "longitude": -47.400 },
      { "latitude": -22.570, "longitude": -47.400 },
      { "latitude": -22.570, "longitude": -47.410 }
    ]
  }'
```

Envie uma posição fora dela:

```bash
curl -X POST http://localhost:3000/telemetry \
  -H "Content-Type: application/json" \
  -d '{ "id": "esp32-01", "lat": -22.580, "lon": -47.405, "spd": 2.1, "bat": 95 }'
```

Sem nenhum app conectado, a saída aparece em `GET /alerts`.

### Eventos do Socket.IO

| Evento | Direção | Conteúdo |
|---|---|---|
| `connection-status` | API → app | Confirma a conexão |
| `telemetry` | API → app | Nova posição de um animal |
| `request-history` | app → API | Pede o histórico de um animal |
| `history-data` | API → app | Responde com o histórico |

## Estrutura

```
index.js             servidor, rotas e Socket.IO
notification.js      envio de push pelo Expo
models/              cerca e histórico de alertas
utils/geofence.js    cálculo de ponto dentro do polígono
```

## Limitações e próximos passos

Este é um protótipo acadêmico, ainda não preparado para produção.

- [ ] Adicionar autenticação: hoje todas as rotas são abertas
- [ ] Enviar alertas a vários celulares, e não só ao token do `.env`
- [ ] Guardar no banco o estado de cada animal, que hoje se perde ao reiniciar a API
- [ ] Separar o `index.js` em rotas, controllers e serviços
- [ ] Criar testes automatizados, começando pelo cálculo da cerca
