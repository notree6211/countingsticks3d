export function createGameSocket(room = "lobby", onMessage = () => {}) {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${protocol}//${location.host}/ws?room=${encodeURIComponent(room)}`);

  ws.onmessage = (event) => {
    try {
      onMessage(JSON.parse(event.data));
    } catch {
      onMessage({ type: "raw", data: event.data });
    }
  };

  return {
    raw: ws,
    send(data) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(data));
      }
    },
    close() {
      ws.close();
    },
  };
}
