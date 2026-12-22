import { apiClient } from "./client";

export interface PushStatus {
  /// Null when the server has no push keys, i.e. push is unavailable.
  publicKey: string | null;
  /// How many of this person's browsers and phones are subscribed.
  devices: number;
}

export const pushApi = {
  async status(): Promise<PushStatus> {
    const response = await apiClient.get<{ success: true; data: PushStatus }>("/push");
    return response.data.data;
  },

  async subscribe(subscription: PushSubscriptionJSON): Promise<void> {
    await apiClient.post("/push/subscribe", { endpoint: subscription.endpoint, keys: subscription.keys });
  },

  async unsubscribe(endpoint: string): Promise<void> {
    await apiClient.post("/push/unsubscribe", { endpoint });
  },
};
