export interface NotificationPayload {
  title: string;
  body: string;
  data?: Record<string, string>;
  // For push: device token; for SMS: phone number; for email: address
  recipient: string;
}

export interface NotificationResult {
  providerMessageId?: string;
  error?: string;
}

export interface INotificationProvider {
  send(payload: NotificationPayload): Promise<NotificationResult>;
}
