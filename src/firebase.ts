import { initializeApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import { getFirestore } from 'firebase/firestore'

// A Firebase web apiKey is a public project identifier, not a credential —
// access is governed by firestore.rules. The Gemini key is the secret one and
// it lives in Secret Manager, reachable only by the /api/ai function.
export const app = initializeApp({
  apiKey: 'AIzaSyB9cKqHAWeXcmo4kMkz7eIR8SEU-AvgcGs',
  authDomain: 'woobin-1295.firebaseapp.com',
  projectId: 'woobin-1295',
  storageBucket: 'woobin-1295.appspot.com',
  messagingSenderId: '550763061280',
  appId: '1:550763061280:web:de1775fe2644ac98d55c45',
})

export const auth = getAuth(app)
// The project's DEFAULT database, deliberately. Firestore's no-cost quota
// applies to only the first database in a project, so an isolated named
// database would have made every read and write billable. Nebulon's
// collections are `worlds` and `aiUsage`; the pre-existing `events`
// collection here belongs to something else and our rules never match it.
export const db = getFirestore(app)
