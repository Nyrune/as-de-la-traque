const SUPABASE_URL = "https://mmqsszrrfawrddaxjcbz.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_ufliNlbYOBijsNws2BH21Q_211-rznA";

const db = window.supabase.createClient(
  SUPABASE_URL,
  SUPABASE_ANON_KEY
);

let players = [];
let currentRole = "visitor";
let currentUser = null;
let discordId = null;
let discordUsername = null;
let moderatorChallengeRefreshTimer = null;

const $ = id => document.getElementById(id);

const escapeHtml = s => String(s ?? "").replace(/[&<>"']/g, c => ({
  "&":"&amp;", "<":"&lt;", ">":"&gt;",
  '"':"&quot;", "'":"&#39;"
}[c]));

const ratio = (wins, losses) => {
  if (!wins && !losses) return "0:0";
  const gcd = (a,b) => b ? gcd(b,a%b) : a;
  const d = gcd(wins,losses);
  return `${wins/d}:${losses/d}`;
};

// ==========================================
// CLASSEMENT
// ==========================================

function render(data) {
  players = data || [];

  $("ladderBody").innerHTML = players.length
    ? players.map((p,i) => {
        const duels = Number(p.duels || 0);
        const wins = Number(p.wins || 0);
        const losses = Number(p.losses || 0);
        const rate = duels ? Math.round(wins/duels*1000)/10 : 0;
        const medal = ["🥇","🥈","🥉"][i] || "";

        return `<tr>
          <td>${p.position} ${medal}</td>
          <td>${escapeHtml(p.roblox)}</td>
          <td>${escapeHtml(p.discord)}</td>
          <td>${duels}</td>
          <td class="wins">${wins}</td>
          <td class="losses">${losses}</td>
          <td class="rate">${rate}%</td>
          <td class="ratio">${ratio(wins,losses)}</td>
        </tr>`;
      }).join("")
    : '<tr><td colspan="8" class="empty">Aucun joueur.</td></tr>';

  $("countPlayers").textContent = players.length;
  $("countDuels").textContent =
    players.reduce((s,p)=>s+Number(p.duels||0),0)/2;

  fillMatchSelects();
}

function fillMatchSelects() {
  const challengerOptions = players.map(p =>
    `<option value="${p.id}">#${p.position} — ${escapeHtml(p.roblox)}</option>`
  ).join("");

  $("challengerSelect").innerHTML = challengerOptions;

  // Sélectionne le joueur #2 par défaut pour avoir un adversaire au-dessus.
  if (players.length > 1) {
    $("challengerSelect").selectedIndex = 1;
  }

  updateDefenderSelect();
}

function updateDefenderSelect() {
  const challengerId = $("challengerSelect").value;
  const challengerIndex = players.findIndex(
    p => String(p.id) === String(challengerId)
  );

  const defenderSelect = $("defenderSelect");

  if ($("matchTypeSelect").value === "friendly") {
    const defenderOptions = players
      .filter(p => String(p.id) !== String(challengerId))
      .map(p =>
        `<option value="${p.id}">#${p.position} — ${escapeHtml(p.roblox)}</option>`
      ).join("");

    defenderSelect.disabled = false;
    defenderSelect.innerHTML = defenderOptions ||
      '<option value="">Aucun adversaire disponible</option>';
    updateWinnerSelect();
    return;
  }

  // Le défenseur autorisé est uniquement le joueur placé juste au-dessus.
  const defender = challengerIndex > 0
    ? players[challengerIndex - 1]
    : null;

  if (!defender) {
    defenderSelect.innerHTML =
      '<option value="">Aucun joueur au-dessus</option>';
    defenderSelect.disabled = true;
    updateWinnerSelect();
    return;
  }

  defenderSelect.disabled = false;
  defenderSelect.innerHTML =
    `<option value="${defender.id}">#${defender.position} — ${escapeHtml(defender.roblox)}</option>`;

  updateWinnerSelect();
}

function updateWinnerSelect() {
  const challengerId = $("challengerSelect").value;
  const defenderId = $("defenderSelect").value;

  const selectedPlayers = players.filter(p =>
    String(p.id) === String(challengerId) ||
    String(p.id) === String(defenderId)
  );

  $("winnerSelect").innerHTML =
    '<option value="">Choisir le vainqueur</option>' +
    selectedPlayers.map(p =>
      `<option value="${p.id}">#${p.position} — ${escapeHtml(p.roblox)}</option>`
    ).join("");
}

async function loadPlayers() {
  const {data,error} = await db.from("players")
    .select("id,position,roblox,discord,duels,wins,losses")
    .eq("active",true)
    .order("position");

  if (error) {
    $("ladderBody").innerHTML =
      `<tr><td colspan="8" class="empty">${escapeHtml(error.message)}</td></tr>`;
    return;
  }

  render(data);
}

// ==========================================
// IDENTITÉ DISCORD
// ==========================================

function getDiscordIdentity(user) {
  const identity = user.identities?.find(
    item => item.provider === "discord"
  );

  const metadata = user.user_metadata || {};
  const identityData = identity?.identity_data || {};

  discordId =
    identity?.provider_id ||
    metadata.provider_id ||
    metadata.sub ||
    null;

  discordUsername =
    metadata.global_name ||
    metadata.full_name ||
    metadata.name ||
    metadata.user_name ||
    identityData.global_name ||
    identityData.full_name ||
    identityData.name ||
    identityData.user_name ||
    "Utilisateur Discord";

  if (discordId) {
    discordId = String(discordId);
  }
}

// ==========================================
// SESSION ET RÔLES
// ==========================================

async function updateSession(session) {
  currentUser = session?.user || null;

  $("signedOut").hidden = !!currentUser;
  $("signedIn").hidden = !currentUser;

  $("registrationPanel").hidden = true;
  $("requestStatusPanel").hidden = true;
  $("registrationModerationPanel").hidden = true;
  $("discordChallengesPanel").hidden = true;
  $("matchPanel").hidden = true;

  if (!currentUser) {
    currentRole = "visitor";
    discordId = null;
    discordUsername = null;
    $("roleBadge").textContent = "Visiteur";
    if (moderatorChallengeRefreshTimer) {
      clearInterval(moderatorChallengeRefreshTimer);
      moderatorChallengeRefreshTimer = null;
    }
    return;
  }

  const {data:userData} = await db.auth.getUser();
  if (userData?.user) currentUser = userData.user;

  getDiscordIdentity(currentUser);

  $("accountText").textContent =
    `Connecté avec Discord : ${discordUsername}`;

  $("registrationDiscord").value = discordUsername;

  const {data:profile} = await db.from("profiles")
    .select("role")
    .eq("id",currentUser.id)
    .maybeSingle();

  currentRole = profile?.role || "visitor";

  $("roleBadge").textContent = ({
    admin:"Administrateur",
    moderator:"Modérateur",
    visitor:"Visiteur"
  })[currentRole] || "Visiteur";

  const isModerator =
    ["admin","moderator"].includes(currentRole);

  $("matchPanel").hidden = !isModerator;
  $("registrationModerationPanel").hidden = !isModerator;
  $("discordChallengesPanel").hidden = !isModerator;

  await loadRegistrationStatus();

  if (isModerator) {
    await loadRegistrationRequests();
    await loadDiscordJoinRequests();
    await loadModeratorChallenges();

    if (!moderatorChallengeRefreshTimer) {
      moderatorChallengeRefreshTimer = setInterval(() => {
        if (["admin", "moderator"].includes(currentRole)) {
          loadModeratorChallenges();
          loadDiscordJoinRequests();
        }
      }, 20000);
    }
  } else if (moderatorChallengeRefreshTimer) {
    clearInterval(moderatorChallengeRefreshTimer);
    moderatorChallengeRefreshTimer = null;
  }
}

// ==========================================
// CONNEXION DISCORD
// ==========================================

async function loginDiscord() {
  const {error} = await db.auth.signInWithOAuth({
    provider:"discord",
    options:{
      redirectTo:window.location.origin
    }
  });

  if (error) alert(error.message);
}

// ==========================================
// DEMANDE D'INSCRIPTION
// ==========================================

async function loadRegistrationStatus() {
  if (!currentUser) return;

  const {data,error} = await db.from("registration_requests")
    .select("status,roblox_username,created_at")
    .eq("user_id",currentUser.id)
    .order("created_at",{ascending:false})
    .limit(1);

  if (error) {
    console.error(error);
    return;
  }

  const request = data?.[0];

  const {data:player} = await db.from("players")
    .select("position,roblox")
    .eq("discord_id",discordId)
    .maybeSingle();

  if (player) {
    $("registrationPanel").hidden = true;
    $("requestStatusPanel").hidden = false;
    $("requestStatusText").textContent =
      `Inscription acceptée ! Tu occupes actuellement la position ${player.position}.`;
    return;
  }

  if (request?.status === "pending") {
    $("registrationPanel").hidden = true;
    $("requestStatusPanel").hidden = false;
    $("requestStatusText").textContent =
      `Demande en attente de validation pour ${request.roblox_username}.`;
    return;
  }

  if (request?.status === "rejected") {
    $("registrationPanel").hidden = false;
    $("requestStatusPanel").hidden = false;
    $("requestStatusText").textContent =
      "Ta précédente demande a été refusée. Tu peux en soumettre une nouvelle.";
    return;
  }

  $("registrationPanel").hidden = false;
  $("requestStatusPanel").hidden = true;
}

async function submitRegistration() {
  const roblox = $("robloxUsername").value.trim();
  $("registrationMessage").textContent = "";

  if (!/^[A-Za-z0-9_]{3,20}$/.test(roblox)) {
    $("registrationMessage").textContent =
      "Nom Roblox invalide : 3 à 20 caractères, lettres, chiffres et _ uniquement.";
    return;
  }

  const {error} = await db.rpc(
    "submit_registration_request",
    {p_roblox_username:roblox}
  );

  if (error) {
    $("registrationMessage").textContent = error.message;
    return;
  }

  $("robloxUsername").value = "";
  $("registrationMessage").textContent =
    "Demande envoyée avec succès !";

  await loadRegistrationStatus();
}

// ==========================================
// AJOUT MANUEL D'UN JOUEUR PAR LE STAFF
// ==========================================

async function addPlayerManually() {
  const robloxUsername = $("manualAddRobloxUsername").value.trim();
  const discordUsername = $("manualAddDiscordUsername").value.trim();
  const discordIdValue = $("manualAddDiscordId").value.trim();

  $("manualAddPlayerMessage").textContent = "";

  if (!/^[A-Za-z0-9_]{3,20}$/.test(robloxUsername)) {
    $("manualAddPlayerMessage").textContent =
      "Nom Roblox invalide : 3 à 20 caractères, lettres, chiffres et _ uniquement.";
    return;
  }

  if (!discordUsername || discordUsername.length > 100) {
    $("manualAddPlayerMessage").textContent =
      "Entre un nom Discord valide (100 caractères maximum).";
    return;
  }

  if (!/^\d{17,20}$/.test(discordIdValue)) {
    $("manualAddPlayerMessage").textContent =
      "Identifiant Discord invalide : entre 17 et 20 chiffres.";
    return;
  }

  const {data, error} = await db.rpc("add_player_manually", {
    p_roblox_username: robloxUsername,
    p_discord_username: discordUsername,
    p_discord_id: discordIdValue
  });

  if (error) {
    $("manualAddPlayerMessage").textContent = error.message;
    return;
  }

  $("manualAddPlayerMessage").textContent =
    `${robloxUsername} a été ajouté à la position #${data.position}.`;

  $("manualAddRobloxUsername").value = "";
  $("manualAddDiscordUsername").value = "";
  $("manualAddDiscordId").value = "";

  await loadPlayers();
}

// ==========================================
// MODÉRATION DES INSCRIPTIONS
// ==========================================

async function loadRegistrationRequests() {
  if (!["admin","moderator"].includes(currentRole)) return;

  const {data,error} = await db.from("registration_requests")
    .select("id,discord_username,roblox_username,created_at,status")
    .eq("status","pending")
    .order("created_at",{ascending:true});

  if (error) {
    $("requestsBody").innerHTML =
      `<tr><td colspan="4">${escapeHtml(error.message)}</td></tr>`;
    return;
  }

  if (!data?.length) {
    $("requestsBody").innerHTML =
      '<tr><td colspan="4" class="empty">Aucune demande en attente.</td></tr>';
    return;
  }

  $("requestsBody").innerHTML = data.map(r => `
    <tr>
      <td>${escapeHtml(r.discord_username)}</td>
      <td>${escapeHtml(r.roblox_username)}</td>
      <td>${new Date(r.created_at).toLocaleDateString("fr-CA")}</td>
      <td>
        <button class="button approve-btn"
          data-id="${r.id}">Accepter</button>
        <button class="button reject-btn"
          data-id="${r.id}">Refuser</button>
      </td>
    </tr>
  `).join("");

  document.querySelectorAll(".approve-btn").forEach(button => {
    button.addEventListener("click", () =>
      reviewRequest(button.dataset.id,"approve")
    );
  });

  document.querySelectorAll(".reject-btn").forEach(button => {
    button.addEventListener("click", () =>
      reviewRequest(button.dataset.id,"reject")
    );
  });
}

async function reviewRequest(id,action) {
  const confirmation = action === "approve"
    ? "Accepter cette inscription et ajouter le joueur au classement ?"
    : "Refuser cette demande ?";

  if (!confirm(confirmation)) return;

  const functionName = action === "approve"
    ? "approve_registration_request"
    : "reject_registration_request";

  const {error} = await db.rpc(functionName,{
    p_request_id:id
  });

  if (error) {
    $("moderationMessage").textContent = error.message;
    return;
  }

  $("moderationMessage").textContent =
    action === "approve"
      ? "Joueur ajouté au classement."
      : "Demande refusée.";

  await loadPlayers();
  await loadRegistrationRequests();
}

// ==========================================
// DEMANDES D'INSCRIPTION VIA /JOIN
// ==========================================

async function loadDiscordJoinRequests() {
  if (!["admin", "moderator"].includes(currentRole)) return;

  const {data, error} = await db.rpc("get_discord_join_requests");

  if (error) {
    $("discordJoinRequestsBody").innerHTML =
      `<tr><td colspan="4" class="empty">${escapeHtml(error.message)}</td></tr>`;
    return;
  }

  if (!data?.length) {
    $("discordJoinRequestsBody").innerHTML =
      '<tr><td colspan="4" class="empty">Aucune demande /join en attente.</td></tr>';
    return;
  }

  $("discordJoinRequestsBody").innerHTML = data.map(request => `
    <tr>
      <td>${escapeHtml(request.discord_username)}</td>
      <td>${escapeHtml(request.roblox_username)}</td>
      <td>${new Date(request.created_at).toLocaleString("fr-CA")}</td>
      <td>
        <button class="button approve-btn discord-join-approve-btn"
          data-id="${escapeHtml(request.request_id)}">Accepter</button>
        <button class="button reject-btn discord-join-reject-btn"
          data-id="${escapeHtml(request.request_id)}">Refuser</button>
      </td>
    </tr>
  `).join("");

  document.querySelectorAll(".discord-join-approve-btn").forEach(button => {
    button.addEventListener("click", () =>
      reviewDiscordJoinRequest(button.dataset.id, "approve")
    );
  });

  document.querySelectorAll(".discord-join-reject-btn").forEach(button => {
    button.addEventListener("click", () =>
      reviewDiscordJoinRequest(button.dataset.id, "reject")
    );
  });
}

async function reviewDiscordJoinRequest(requestId, action) {
  const confirmation = action === "approve"
    ? "Accepter cette demande et ajouter le joueur à la dernière position du classement ?"
    : "Refuser cette demande d'inscription ?";

  if (!confirm(confirmation)) return;

  $("discordJoinModerationMessage").textContent = "";

  const functionName = action === "approve"
    ? "approve_discord_join_request"
    : "reject_discord_join_request";

  const {data, error} = await db.rpc(functionName, {
    p_request_id: requestId
  });

  if (error) {
    $("discordJoinModerationMessage").textContent = error.message;
    return;
  }

  $("discordJoinModerationMessage").textContent =
    action === "approve"
      ? (data?.already_registered
          ? `Ce compte était déjà inscrit (#${data.position}). La demande a été fermée.`
          : `Joueur ajouté au classement à la position #${data.position}.`)
      : "Demande d'inscription refusée.";

  await loadPlayers();
  await loadDiscordJoinRequests();
}

// ==========================================
// DÉFIS DISCORD À TRAITER
// ==========================================

async function loadModeratorChallenges() {
  if (!["admin", "moderator"].includes(currentRole)) return;

  const {data, error} = await db.rpc("get_moderator_duel_challenges");

  if (error) {
    $("discordChallengesBody").innerHTML =
      `<tr><td colspan="7" class="empty">${escapeHtml(error.message)}</td></tr>`;
    return;
  }

  if (!data?.length) {
    $("discordChallengesBody").innerHTML =
      '<tr><td colspan="7" class="empty">Aucun défi en attente de résultat.</td></tr>';
    return;
  }

  $("discordChallengesBody").innerHTML = data.map(challenge => {
    const isAccepted = challenge.status === "accepted";
    const duelLabel = challenge.duel_type === "ranked"
      ? "⚔️ Compétitif"
      : "🤝 Amical";
    const statusLabel = isAccepted
      ? '<span class="challenge-status accepted">Accepté — résultat à saisir</span>'
      : '<span class="challenge-status pending">En attente de réponse Discord</span>';
    const resultControl = isAccepted
      ? `<div class="challenge-result">
          <select class="challenge-winner-select" data-challenge-id="${escapeHtml(challenge.challenge_id)}">
            <option value="">Choisir le gagnant</option>
            <option value="${escapeHtml(challenge.challenger_player_id)}">Challenger — ${escapeHtml(challenge.challenger_roblox)}</option>
            <option value="${escapeHtml(challenge.defender_player_id)}">Défenseur — ${escapeHtml(challenge.defender_roblox)}</option>
          </select>
          <button class="button challenge-record-btn" data-id="${escapeHtml(challenge.challenge_id)}">Enregistrer</button>
        </div>`
      : '<span class="hint">Disponible après acceptation</span>';

    return `<tr>
      <td>${duelLabel}</td>
      <td>#${challenge.challenger_position} — ${escapeHtml(challenge.challenger_roblox)}</td>
      <td>#${challenge.defender_position} — ${escapeHtml(challenge.defender_roblox)}</td>
      <td>${new Date(challenge.created_at).toLocaleString("fr-CA")}</td>
      <td>${statusLabel}</td>
      <td>${resultControl}</td>
      <td>
        <button class="button challenge-remove-btn" data-id="${escapeHtml(challenge.challenge_id)}">
          Retirer
        </button>
      </td>
    </tr>`;
  }).join("");

  document.querySelectorAll(".challenge-record-btn").forEach(button => {
    button.addEventListener("click", () =>
      completeDiscordChallenge(button.dataset.id)
    );
  });

  document.querySelectorAll(".challenge-remove-btn").forEach(button => {
    button.addEventListener("click", () =>
      withdrawDiscordChallenge(button.dataset.id)
    );
  });
}

async function completeDiscordChallenge(challengeId) {
  $("discordChallengesMessage").textContent = "";

  const winnerSelect = document.querySelector(
    `.challenge-winner-select[data-challenge-id="${challengeId}"]`
  );

  if (!winnerSelect?.value) {
    $("discordChallengesMessage").textContent =
      "Choisis le gagnant avant d'enregistrer le résultat.";
    return;
  }

  if (!confirm("Confirmer le gagnant de ce duel et mettre à jour les statistiques ?")) {
    return;
  }

  const {error} = await db.rpc("complete_duel_challenge", {
    p_challenge_id: challengeId,
    p_winner_player_id: winnerSelect.value
  });

  if (error) {
    $("discordChallengesMessage").textContent = error.message;
    return;
  }

  $("discordChallengesMessage").textContent =
    "Résultat enregistré. Le classement et les statistiques ont été actualisés.";

  await loadPlayers();
  await loadModeratorChallenges();
}

async function withdrawDiscordChallenge(challengeId) {
  if (!confirm("Retirer ce défi de la file de modération ? Il ne pourra plus être accepté ni recevoir de résultat.")) {
    return;
  }

  $("discordChallengesMessage").textContent = "";

  const {error} = await db.rpc("withdraw_duel_challenge", {
    p_challenge_id: challengeId
  });

  if (error) {
    $("discordChallengesMessage").textContent = error.message;
    return;
  }

  $("discordChallengesMessage").textContent =
    "Défi retiré de la file de modération.";

  await loadModeratorChallenges();
}

// ==========================================
// DUELS
// ==========================================

async function recordMatch() {
  const challenger_id = $("challengerSelect").value;
  const defender_id = $("defenderSelect").value;
  const winner_id = $("winnerSelect").value;
  const matchType = $("matchTypeSelect").value;

  $("matchMessage").textContent = "";

  if (!challenger_id || !defender_id || !winner_id) {
    $("matchMessage").textContent =
      "Sélectionne les deux joueurs et le vainqueur.";
    return;
  }

  if (challenger_id === defender_id) {
    $("matchMessage").textContent =
      "Un joueur ne peut pas se défier lui-même.";
    return;
  }

  const functionName = matchType === "friendly"
    ? "record_friendly_match"
    : "record_ladder_match";

  const {error} = await db.rpc(functionName,{
    p_challenger:challenger_id,
    p_defender:defender_id,
    p_winner:winner_id
  });

  if (error) {
    $("matchMessage").textContent = error.message;
    return;
  }

  $("matchMessage").textContent =
    matchType === "friendly"
      ? "Duel amical enregistré. Les positions n'ont pas été modifiées."
      : "Résultat enregistré avec succès.";

  await loadPlayers();
}

// ==========================================
// INITIALISATION
// ==========================================

async function init() {
  $("loginBtn").addEventListener("click",loginDiscord);
  $("logoutBtn").addEventListener("click",async()=>{
    await db.auth.signOut();
  });

  $("refreshBtn").addEventListener("click",loadPlayers);
  $("submitRegistrationBtn").addEventListener(
    "click",submitRegistration
  );
  $("refreshRequestsBtn").addEventListener(
    "click",loadRegistrationRequests
  );
  $("manualAddPlayerBtn").addEventListener("click",addPlayerManually);
  $("refreshDiscordJoinRequestsBtn").addEventListener("click",loadDiscordJoinRequests);
  $("refreshChallengesBtn").addEventListener("click",loadModeratorChallenges);
  $("recordBtn").addEventListener("click",recordMatch);
  $("challengerSelect").addEventListener("change",updateDefenderSelect);
  $("defenderSelect").addEventListener("change",updateWinnerSelect);
  $("matchTypeSelect").addEventListener("change",updateDefenderSelect);

  db.auth.onAuthStateChange((_event,session)=>{
    setTimeout(()=>updateSession(session),0);
  });

  const {data:{session}} = await db.auth.getSession();

  await updateSession(session);
  await loadPlayers();
}

init();
