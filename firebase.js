// MTG Tracker: shared archive on Firebase (Firestore + Google sign-in), with a group code.
// The page asks for the archive through window.claude.use('db' | 'assets'), the same
// interface it had inside Claude; this file answers it once the player is signed in and
// belongs to the group. Until then the life counter works on its own.
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, getRedirectResult, signOut } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, onSnapshot, addDoc, setDoc, deleteDoc, getDoc, writeBatch } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyDbPPfzaIK8VC6BuKGI_yit9KTFAFG2NOU",
  authDomain: "mtg-tracker-59dde.firebaseapp.com",
  projectId: "mtg-tracker-59dde",
  storageBucket: "mtg-tracker-59dde.firebasestorage.app",
  messagingSenderId: "159905125787",
  appId: "1:159905125787:web:5f660399935e362a513d3e"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const fs = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

// ---- the same small interface the page already uses
const wrapCol = path => ({
  onSnapshot: (next, err) => onSnapshot(collection(fs, path), { includeMetadataChanges: true }, next, err),
  add: data => addDoc(collection(fs, path), data),
});
const wrapDoc = path => ({
  set: data => setDoc(doc(fs, path), JSON.parse(JSON.stringify(data))),
  delete: () => deleteDoc(doc(fs, path)),
  get: () => getDoc(doc(fs, path)),
});
const DB = { collection: wrapCol, doc: wrapDoc };
// pictures go into the deck itself, compressed (Firebase's free plan has no file storage)
const ASSETS = {
  upload: blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res({ id: '', url: r.result }); r.onerror = rej; r.readAsDataURL(blob); }),
};

const release = () => window.__mtg.give({ db: DB, assets: ASSETS });

// ---- sign-in and group screen
const gate = document.getElementById('gate'), box = document.getElementById('gateBox');
const show = html => { box.innerHTML = html; gate.classList.add('open'); };
const hide = () => gate.classList.remove('open');
const say = t => { const m = document.getElementById('gMsg'); if (m) { m.hidden = !t; m.textContent = t || ''; } };
let skipped = false;

function loginView() {
  show(`<img src="icon-192.png" alt="" class="gLogo"><h2>MTG Tracker</h2>
    <p class="note">Entra con Google per usare mazzi, partite e classifica del gruppo. Il contavita funziona anche senza accedere.</p>
    <div class="btns" style="flex-direction:column"><button class="pri" id="gGoogle">Entra con Google</button><button id="gSkip">Gioca senza accedere</button></div>
    <p class="warn" id="gMsg" hidden></p>`);
  document.getElementById('gGoogle').onclick = async () => {
    say('');
    try { await signInWithPopup(auth, new GoogleAuthProvider()); }
    catch (e) {
      if (/popup|cancelled/i.test(e.code || '')) { try { await signInWithRedirect(auth, new GoogleAuthProvider()); } catch (e2) { say('Accesso non riuscito: ' + (e2.code || e2.message)); } }
      else say(e.code === 'auth/unauthorized-domain' ? 'Questo indirizzo non è ancora autorizzato in Firebase (Authentication → Impostazioni → Domini autorizzati).' : 'Accesso non riuscito: ' + (e.code || e.message));
    }
  };
  document.getElementById('gSkip').onclick = () => { skipped = true; hide(); };
}

async function joinView(user) {
  let started = false;
  try { started = (await getDoc(doc(fs, 'config/public'))).exists(); }
  catch (e) { show(`<h2>Errore</h2><p class="note">Non riesco a leggere l'archivio: ${e.code || e.message}. Controlla che le regole di Firestore siano state pubblicate.</p><div class="btns"><button id="gOut">Esci</button></div>`); document.getElementById('gOut').onclick = () => signOut(auth); return; }
  show(`<img src="icon-192.png" alt="" class="gLogo"><h2>${started ? 'Entra nel gruppo' : 'Crea il gruppo'}</h2>
    <p class="note">${started ? 'Scrivi il codice del gruppo che ti ha dato chi ha creato l\'app. Lo chiede solo la prima volta.' : 'Sei il primo: scegli un codice segreto e dallo ai tuoi amici. Servirà a loro per entrare.'}</p>
    <div class="form"><label>Codice del gruppo<input type="text" id="gCode" autocomplete="off" autocapitalize="off" spellcheck="false"></label></div>
    <div class="btns" style="flex-direction:column"><button class="pri" id="gGo">${started ? 'Entra' : 'Crea il gruppo'}</button><button id="gOut">Esci (${user.email})</button></div>
    <p class="warn" id="gMsg" hidden></p>`);
  document.getElementById('gOut').onclick = () => signOut(auth);
  document.getElementById('gGo').onclick = async () => {
    const code = document.getElementById('gCode').value.trim();
    if (code.length < 4) return say('Il codice deve avere almeno 4 caratteri.');
    try {
      if (!started) {
        await setDoc(doc(fs, 'config/secret'), { code });
        await setDoc(doc(fs, 'config/public'), { since: Date.now() });
      }
      await setDoc(doc(fs, 'members/' + user.uid), { code, email: user.email || '', name: user.displayName || '', at: Date.now() });
      hide(); release();
    } catch (e) { say(e.code === 'permission-denied' ? 'Codice sbagliato.' : 'Non riuscito: ' + (e.code || e.message)); }
  };
}

getRedirectResult(auth).catch(() => {});
onAuthStateChanged(auth, async user => {
  if (!user) { if (!skipped) loginView(); return; }
  let member = false;
  try { member = (await getDoc(doc(fs, 'members/' + user.uid))).exists(); } catch (e) { member = false; }
  if (member) { hide(); release(); } else joinView(user);
});

// ---- account and restore, from the menu
window.mtgAccount = () => {
  const u = auth.currentUser;
  if (!u) { skipped = false; loginView(); return; }
  show(`<h2>Account</h2><p class="note">Sei entrato come ${u.email}.</p><div class="btns" style="flex-direction:column"><button id="gOut">Esci</button><button id="gClose">Chiudi</button></div>`);
  document.getElementById('gOut').onclick = async () => { await signOut(auth); location.reload(); };
  document.getElementById('gClose').onclick = hide;
};
// a backup made with "Copia di sicurezza" (here or in the Claude version) goes back into the archive
window.mtgRestore = async text => {
  const data = JSON.parse(text), decks = data.mazzi || [], games = data.partite || [];
  const items = [...decks.map(d => ['decks/' + d.id, d]), ...games.map(g => ['games/' + (g.id || ('g' + g.at)), g])];
  for (let i = 0; i < items.length; i += 400) {
    const b = writeBatch(fs);
    items.slice(i, i + 400).forEach(([p, v]) => { const { id, ...body } = v; b.set(doc(fs, p), JSON.parse(JSON.stringify(body))); });
    await b.commit();
  }
  return { decks: decks.length, games: games.length };
};
