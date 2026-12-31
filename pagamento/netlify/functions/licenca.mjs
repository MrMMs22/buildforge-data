// Confere no Stripe se uma compra do BuildForge Pro foi paga.
// Variáveis no Netlify (Site configuration > Environment variables):
//   STRIPE_SECRET_KEY   chave restrita do Stripe com leitura de "Checkout Sessions" (rk_live_...)
//   STRIPE_PAYMENT_LINK id do link de pagamento do Pro (plink_...), para aceitar só compras desse link
//   EXT_ORIGIN          chrome-extension://<id da extensão> (opcional, limita quem pode perguntar)
const json = (body, status, origin) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'access-control-allow-origin': origin || '*', 'cache-control': 'no-store' },
});

export default async (req) => {
  const allow = process.env.EXT_ORIGIN || '*';
  const id = new URL(req.url).searchParams.get('session_id') || '';
  if (!/^cs_(live|test)_[A-Za-z0-9]+$/.test(id)) return json({ ok: false, error: 'código inválido' }, 400, allow);
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return json({ ok: false, error: 'não configurado' }, 500, allow);
  const r = await fetch(`https://api.stripe.com/v1/checkout/sessions/${id}`, { headers: { authorization: `Bearer ${key}` } });
  if (!r.ok) return json({ ok: false }, 200, allow);
  const s = await r.json();
  const link = process.env.STRIPE_PAYMENT_LINK;
  const ok = s.payment_status === 'paid' && (!link || s.payment_link === link);
  return json({ ok }, 200, allow);
};
