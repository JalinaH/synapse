// Server actions, grouped by area. Each module is a "use server" file that
// validates input and delegates to src/server/. This barrel keeps the
// `@/app/actions` import path stable for components.
export { signIn, signOut, signUp, updateProfile } from "./auth";
export { chatWithBrain, type ChatResult } from "./chat";
export { exportNotes, importNotes } from "./import-export";
export { addNote, deleteNote, retryNoteIndexing, searchNotes, updateNote } from "./notes";
