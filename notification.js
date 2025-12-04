import { Expo } from "expo-server-sdk";
let expo = new Expo();

export async function sendPushNotification(pushToken, message) {
  if (!Expo.isExpoPushToken(pushToken)) {
    console.log("Token inválido:", pushToken);
    return;
  }

  const messages = [{
    to: pushToken,
    sound: "default",
    title: "Alerta de Cerca Virtual",
    body: message,
    data: { type: "geofence-alert" }
  }];

  const chunks = expo.chunkPushNotifications(messages);
  for (const chunk of chunks) {
    try {
      const receipts = await expo.sendPushNotificationsAsync(chunk);
      console.log("Notificação enviada:", receipts);
    } catch (error) {
      console.error("Erro ao enviar notificação:", error);
    }
  }
}
