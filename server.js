// Tienda de plantillas: el cliente paga con tarjeta DENTRO de la página (Mercado Pago Card Payment Brick)
// y recibe su link de descarga personal. Los datos de la tarjeta nunca pasan por este servidor: el navegador
// los convierte en un token seguro y acá solo se recibe ese token.
// Uso: npm i  y luego  MP_TOKEN=APP_USR-xxxx MP_PUBLIC_KEY=APP_USR-xxxx node server.js
// Carpetas: public/index.html  y  plantillas/plantilla1.zip, plantillas/plantilla2.zip
const express = require("express"), crypto = require("crypto"), path = require("path");
const app = express(); app.use(express.json());
const TOKEN = process.env.MP_TOKEN, PUBLIC_KEY = process.env.MP_PUBLIC_KEY, PRECIO = 5000; // precio en pesos
const PRODUCTOS = {
  p1: { archivo: "plantillas/plantilla1.zip" },
  p2: { archivo: "plantillas/plantilla2.zip" },
};
const pedidos = new Map(); // referencia -> { producto, orderId, pagado, token, vence, usos } (en producción usá una base de datos)
const mp = (url, opt = {}) => fetch("https://api.mercadopago.com" + url, { ...opt, headers: {
  Authorization: "Bearer " + TOKEN, "Content-Type": "application/json", ...(opt.headers || {}) } }).then(r => r.json());

// Decide qué mostrarle al cliente según el estado de la orden en Mercado Pago.
function evaluar(ref, o, orden) {
  const pagos = orden.transactions?.payments || [];
  if (pagos.some(x => x.status_detail === "accredited")) {
    if (!o.pagado) Object.assign(o, { pagado: true, token: crypto.randomBytes(24).toString("hex"), vence: Date.now() + 7 * 864e5, usos: 0 });
    return { estado: "aprobado", link: "/descarga/" + o.token };
  }
  if (["created", "processing", "action_required"].includes(orden.status)) return { estado: "pendiente", ref };
  return { estado: "rechazado" };
}

app.get("/config", (req, res) => res.json({ publicKey: PUBLIC_KEY, precio: PRECIO }));

app.post("/pagar", async (req, res) => {
  try {
    const b = req.body; if (!PRODUCTOS[b.producto] || !b.token) return res.status(400).json({ estado: "error" });
    const ref = crypto.randomUUID(), monto = PRECIO.toFixed(2), o = { producto: b.producto, pagado: false };
    pedidos.set(ref, o); // el precio lo define el servidor, nunca el navegador
    const orden = await mp("/v1/orders", { method: "POST", headers: { "X-Idempotency-Key": ref }, body: JSON.stringify({
      type: "online", processing_mode: "automatic", total_amount: monto, external_reference: ref,
      payer: { email: b.payer?.email, identification: b.payer?.identification },
      transactions: { payments: [{ amount: monto, payment_method: {
        id: b.payment_method_id, type: b.type, token: b.token, installments: b.installments } }] } }) });
    o.orderId = orden.id; res.json(evaluar(ref, o, orden));
  } catch (e) { console.error(e); res.status(500).json({ estado: "error" }); }
});

// Para pagos que quedan pendientes de confirmación: la página consulta acá.
app.get("/estado/:ref", async (req, res) => {
  try {
    const o = pedidos.get(req.params.ref); if (!o?.orderId) return res.status(404).json({ estado: "error" });
    res.json(evaluar(req.params.ref, o, await mp("/v1/orders/" + o.orderId)));
  } catch (e) { res.status(500).json({ estado: "error" }); }
});

app.get("/descarga/:t", (req, res) => {
  const o = [...pedidos.values()].find(x => x.token === req.params.t);
  if (!o || Date.now() > o.vence || o.usos >= 5) return res.status(410).send("Este link venció.");
  o.usos++; res.download(path.join(__dirname, PRODUCTOS[o.producto].archivo));
});

app.use(express.static(path.join(__dirname, "public")));
app.listen(process.env.PORT || 3000);
