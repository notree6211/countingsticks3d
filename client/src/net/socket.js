// Reconnecting WebSocket wrapper. onStatus("CONNECTED"|"DISCONNECTED"), onMessage(obj).
export function createGameSocket(room = "main", handlers = {}) {
  const { onMessage = () => {}, onStatus = () => {} } = handlers;
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${protocol}//${location.host}/ws?room=${encodeURIComponent(room)}`;
  const queue = [];
  let ws = null;
  let closedByUser = false;
  let retry = 0;
  let timer = null;

  const connect = () => {
    ws = new WebSocket(url);
    ws.onopen = () => {
      retry = 0;
      onStatus("CONNECTED");
      while (queue.length > 0 && ws.readyState === WebSocket.OPEN) ws.send(queue.shift());
    };
    ws.onmessage = (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      onMessage(msg);
    };
    ws.onclose = () => {
      onStatus("DISCONNECTED");
      if (closedByUser) return;
      const delay = Math.min(8000, 500 * 2 ** retry++);
      clearTimeout(timer);
      timer = setTimeout(connect, delay);
    };
    ws.onerror = () => {
      try { ws.close(); } catch {}
    };
  };

  onStatus("DISCONNECTED");
  connect();

  return {
    get connected() {
      return ws && ws.readyState === WebSocket.OPEN;
    },
    send(payload) {
      const raw = JSON.stringify(payload);
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(raw);
      else if (payload.type !== "state" && payload.type !== "ping") queue.push(raw); // never queue stale movement
      while (queue.length > 64) queue.shift();
    },
    close() {
      closedByUser = true;
      clearTimeout(timer);
      onStatus("DISCONNECTED");
      ws?.close();
    },
  };
}
