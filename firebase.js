// The only file that talks to Google. Loaded on demand, so the app works without it.
import config from './firebase-config.js';

const SDK = 'https://www.gstatic.com/firebasejs/13.5.1/firebase-';

export async function connect() {
  const [{ initializeApp }, auth, fs] = await Promise.all(['app', 'auth', 'firestore'].map(n => import(SDK + n + '.js')));
  const app = initializeApp(config);
  const users = auth.getAuth(app);
  const db = fs.getFirestore(app);
  const ref = path => fs.doc(db, path);
  return {
    put: (path, value) => fs.setDoc(ref(path), value),
    del: path => fs.deleteDoc(ref(path)),
    get: async path => (await fs.getDocFromServer(ref(path))).data() ?? null,
    watch(uid, onShifts, onSettings) {
      const options = { includeMetadataChanges: true };
      const failed = e => console.error(e);
      // only answers from the server count: an empty cache must never erase the phone
      const a = fs.onSnapshot(fs.collection(db, 'users', uid, 'shifts'), options,
        s => s.metadata.fromCache || onShifts(s.docs.map(d => d.data())), failed);
      const b = fs.onSnapshot(ref(`users/${uid}/meta/settings`), options,
        s => s.metadata.fromCache || onSettings(s.data() ?? null), failed);
      return () => { a(); b(); };
    },
    onUser: fn => auth.onAuthStateChanged(users, u => fn(u && { uid: u.uid, email: u.email })),
    signIn: (email, password) => auth.signInWithEmailAndPassword(users, email, password),
    register: (email, password) => auth.createUserWithEmailAndPassword(users, email, password),
    reset: email => auth.sendPasswordResetEmail(users, email),
    signOut: () => auth.signOut(users),
  };
}
