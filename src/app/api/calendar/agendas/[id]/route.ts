import { withAuth } from "@/lib/api";
import * as http from "@/server/http/calendar-agendas";

export const dynamic = "force-dynamic";

export const GET = withAuth(http.GET_ONE);
export const PATCH = withAuth(http.PATCH);
export const DELETE = withAuth(http.DELETE);
