const path = require("path");
const express = require("express");
const cors = require("cors");
const fetch = require("node-fetch");

const app = express();
app.use(cors());
app.use(express.json());

// Serve la pagina web che sta dentro la cartella "public"
app.use(express.static(path.join(__dirname, "public")));

// Prende le chiavi dalle impostazioni segrete del server (Render)
const PAYPAL_CLIENT_ID = process.env.PAYPAL_CLIENT_ID || "";
const PAYPAL_CLIENT_SECRET = process.env.PAYPAL_CLIENT_SECRET || "";

// "sandbox" per le prove, "live" per i soldi veri
const PAYPAL_API_BASE =
  process.env.PAYPAL_ENV === "live"
    ? "https://api-m.paypal.com"
    : "https://api-m.sandbox.paypal.com";

const PACKS = {
  "500": { credits: 500, price: "2.99" },
  "1000": { credits: 1000, price: "5.00" },
  "5000": { credits: 5000, price: "6.99" },
  "10000": { credits: 10000, price: "8.99" }
};

async function getPayPalAccessToken() {
  if (!PAYPAL_CLIENT_ID || !PAYPAL_CLIENT_SECRET) {
    throw new Error("Mancano PAYPAL_CLIENT_ID o PAYPAL_CLIENT_SECRET su Render.");
  }

  const auth = Buffer.from(`${PAYPAL_CLIENT_ID}:${PAYPAL_CLIENT_SECRET}`).toString("base64");
  const res = await fetch(`${PAYPAL_API_BASE}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: "grant_type=client_credentials"
  });

  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(`Errore token PayPal: ${JSON.stringify(data)}`);
  }
  return data.access_token;
}

// Crea l'ordine PayPal
app.post("/api/paypal/create-order", async (req, res) => {
  try {
    const { packId } = req.body;
    const pack = PACKS[String(packId)];
    if (!pack) {
      return res.status(400).json({ error: "Pacchetto non valido." });
    }

    const accessToken = await getPayPalAccessToken();
    const orderRes = await fetch(`${PAYPAL_API_BASE}/v2/checkout/orders`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        intent: "CAPTURE",
        purchase_units: [
          {
            description: `Talent Scout - ${pack.credits} Crediti Virtuali`,
            custom_id: String(pack.credits),
            amount: {
              currency_code: "EUR",
              value: pack.price
            }
          }
        ]
      })
    });

    const orderData = await orderRes.json();
    if (!orderRes.ok || !orderData.id) {
      return res.status(500).json({ error: "Errore creazione ordine PayPal." });
    }

    return res.json({ id: orderData.id });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Errore del server." });
  }
});

// Verifica che il pagamento su PayPal sia stato completato davvero
app.post("/api/paypal/capture-order", async (req, res) => {
  try {
    const { orderID, packId } = req.body;
    const pack = PACKS[String(packId)];
    if (!orderID || !pack) {
      return res.status(400).json({ error: "Ordine non valido." });
    }

    const accessToken = await getPayPalAccessToken();
    const captureRes = await fetch(`${PAYPAL_API_BASE}/v2/checkout/orders/${orderID}/capture`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      }
    });

    const captureData = await captureRes.json();
    if (!captureRes.ok || captureData.status !== "COMPLETED") {
      return res.status(400).json({ error: "Pagamento non completato." });
    }

    const unit = captureData.purchase_units?.[0];
    const cap = unit?.payments?.captures?.[0];
    const paidAmount = cap?.amount?.value;
    const paidCurrency = cap?.amount?.currency_code;

    if (paidCurrency !== "EUR" || paidAmount !== pack.price) {
      return res.status(400).json({ error: "Importo non corrispondente." });
    }

    return res.json({
      success: true,
      creditsAdded: pack.credits,
      orderId: captureData.id
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Errore verifica pagamento." });
  }
});

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server attivo sulla porta ${PORT}`);
});
