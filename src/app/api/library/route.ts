import { endpoint } from "@/server/api";
import { readLibrary, saveLibraryEntry } from "@/server/library";

export const GET = endpoint(readLibrary);
export const POST = endpoint(saveLibraryEntry);
