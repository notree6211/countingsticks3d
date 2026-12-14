export function createGameSocket(room = "main", handlers = {}) {
  const { onMessage = () => {}, onStatus = () => {} } = handlers;
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${protocol}//${location.host}/ws?room=${encodeURIComponent(room)}`);
  const queue = [];

  onStatus("DISCONNECTED");

  ws.onopen = () => {
    onStatus("CONNECTED");
    while (queue.length > 0) {
      ws.send(JSON.stringify(queue.shift()));
    }
  };

  ws.onmessage = (event) => {
    try {
      onMessage(JSON.parse(event.data));
    } catch {
      // Ignore non-JSON frames
    }
  };

  ws.onclose = () => {
    onStatus("DISCONNECTED");
  };

  ws.onerror = () => {
    onStatus("DISCONNECTED");
  };

  return {
    send(payload) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
      } else {
        queue.push(payload);
      }
    },
    close() {
      onStatus("DISCONNECTED");
      ws.close();
    },
  };
}
