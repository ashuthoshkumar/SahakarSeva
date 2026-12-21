// Authenticated Server-Sent Events (SSE) hub for real-time Suraksha Bandhu SOS alerts
const clients = new Set();

export function addSosClient(res, user) {
  const client = { res, user };
  clients.add(client);
  return () => {
    clients.delete(client);
  };
}

export function broadcastSosEvent(eventName, payload, societyId = null) {
  const serialized = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of clients) {
    const { user, res } = client;
    const isGlobalAdmin = user.role === 'federation_admin' || user.role === 'super_admin';
    const isSameSociety = societyId && user.societyId && user.societyId === societyId;
    const isOwner = payload.workerId && user.workerId && user.workerId === payload.workerId;
    if (isGlobalAdmin || isSameSociety || isOwner || !societyId) {
      try {
        res.write(serialized);
      } catch {
        clients.delete(client);
      }
    }
  }
}
