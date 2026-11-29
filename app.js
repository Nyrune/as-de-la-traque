/*
  CONFIGURATION: paste the Project URL and anon/public key from
  Supabase > Project Settings > API.
*/
const SUPABASE_URL = "https://mmqsszrrfawrddaxjcbz.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_ufliNlbYOBijsNws2BH21Q_211-rznA";

const configured = SUPABASE_URL.startsWith("https://") &&
  !SUPABASE_URL.includes("PASTE_") && !SUPABASE_ANON_KEY.includes("PASTE_");
const db = configured ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

let players = [];
let currentRole = "visitor";
let currentUser = null;

const $ = (id) => document.getElementById(id);
const ratio = (wins, losses) => {
  if (!wins && !losses) return "0:0";
  const gcd = (a,b) => b ? gcd(b,a % b) : a;
  const d = gcd(wins, losses);
  return `${wins/d}:${losses/d}`;
};
const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({
  "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
}[c]));

function render(playersData) {
  players = playersData || [];
  const body = $("ladderBody");
  if (!players.length) {
    body.innerHTML = '<tr><td colspan="8" class="empty">Aucun joueur dans le classement.</td></tr>';
  } else {
    body.innerHTML = players.map((p,i) => {
      const duels = Number(p.duels || 0), wins = Number(p.wins || 0), losses = Number(p.losses || 0);
      const rate = duels ? Math.round(wins / duels * 1000) / 10 : 0;
      const medal = i === 0 ? " 🥇" : i === 1 ? " 🥈" : i === 2 ? " 🥉" : "";
      return `<tr>
        <td>${p.position}${medal}</td><td>${escapeHtml(p.roblox)}</td><td>${escapeHtml(p.discord)}</td>
        <td>${duels}</td><td class="wins">${wins}</td><td class="losses">${losses}</td>
        <td class="rate">${rate}%</td><td class="ratio">${ratio(wins,losses)}</td>
      </tr>`;
    }).join("");
  }
  $("countPlayers").textContent = players.length;
  $("countDuels").textContent = players.reduce((s,p)=>s+Number(p.duels||0),0)/2;
  $("countWins").textContent = players.reduce((s,p)=>s+Number(p.wins||0),0);
  fillMatchSelects();
}

function fillMatchSelects() {
  const opts = players.map(p => `<option value="${p.id}">#${p.position} — ${escapeHtml(p.roblox)}</option>`).join("");
  $("challengerSelect").innerHTML = opts;
  $("defenderSelect").innerHTML = opts;
  $("winnerSelect").innerHTML = '<option value="">Choisir le vainqueur</option>' + opts;
}

async function loadPlayers() {
  if (!db) {
    $("ladderBody").innerHTML = '<tr><td colspan="8" class="empty">Configuration requise : ajoute les clés Supabase dans app.js. Consulte le fichier README.</td></tr>';
    return;
  }
  const { data, error } = await db.from("players")
    .select("id, position, roblox, discord, duels, wins, losses")
    .eq("active", true).order("position");
  if (error) { $("ladderBody").innerHTML = `<tr><td colspan="8" class="empty">${escapeHtml(error.message)}</td></tr>`; return; }
  render(data);
}

async function updateSession(session) {
  currentUser = session?.user || null;
  $("signedOut").hidden = !!currentUser;
  $("signedIn").hidden = !currentUser;
  $("matchPanel").hidden = true;
  if (!currentUser) {
    currentRole = "visitor"; $("roleBadge").textContent = "Visiteur";
    return;
  }
const discordIdentity = currentUser.identities?.find(
  identity => identity.provider === "discord"
);

const discordName =
  discordIdentity?.identity_data?.full_name ||
  discordIdentity?.identity_data?.name ||
  currentUser.user_metadata?.full_name ||
  currentUser.user_metadata?.name ||
  "Joueur Discord";

$("accountText").textContent = `Connecté : ${discordName}`;
  const { data } = await db.from("profiles").select("role").eq("id",currentUser.id).single();
  currentRole = data?.role || "visitor";
  $("roleBadge").textContent = ({admin:"Administrateur",moderator:"Modérateur",visitor:"Visiteur"})[currentRole] || "Visiteur";
  $("matchPanel").hidden = !["admin","moderator"].includes(currentRole);
}

async function init() {
  if (!db) { await loadPlayers(); return; }
  const { data: { session } } = await db.auth.getSession();
  await updateSession(session);
  db.auth.onAuthStateChange((_event,s) => { setTimeout(()=>updateSession(s),0); });
  await loadPlayers();
}
$("refreshBtn").addEventListener("click", loadPlayers);
$("loginBtn").addEventListener("click", async () => {
  const { error } = await db.auth.signInWithOAuth({
    provider: "discord",
    options: {
      redirectTo: window.location.origin
    }
  });

  if (error) alert(error.message);
});
$("logoutBtn").addEventListener("click", async () => { await db.auth.signOut(); });
$("recordBtn").addEventListener("click", async () => {
  const challenger_id = $("challengerSelect").value;
  const defender_id = $("defenderSelect").value;
  const winner_id = $("winnerSelect").value;
  $("matchMessage").textContent = "";
  if (!challenger_id || !defender_id || !winner_id) { $("matchMessage").textContent = "Sélectionne les deux joueurs et le vainqueur."; return; }
  if (challenger_id === defender_id) { $("matchMessage").textContent = "Un joueur ne peut pas se défier lui-même."; return; }
  const { error } = await db.rpc("record_ladder_match", {p_challenger:challenger_id,p_defender:defender_id,p_winner:winner_id});
  if (error) { $("matchMessage").textContent = error.message; return; }
  $("matchMessage").textContent = "Duel enregistré et classement actualisé.";
  await loadPlayers();
});
init();
