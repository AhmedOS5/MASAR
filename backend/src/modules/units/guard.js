// A route guard for the organization's product units: the caller needs the permission AND the unit must be switched on
// for their organization (same rule MEAL uses). `unitGuard(app, "hr", "الموارد البشرية")` returns `can(permission)`
// that gives the `{ preHandler }` route options.
import { forbidden } from "../../lib/errors.js";
import { unitsFor, unitStatus } from "./routes.js";

export function unitGuard(app, key, label) {
  return (permission) => {
    const base = app.guard({ permission });
    return {
      async preHandler(request) {
        await base(request);
        const [unit] = await unitsFor(app.db, request.auth.organizationId, { key });
        if (!unit || !["active", "setup_required"].includes(unitStatus(unit))) throw forbidden(`وحدة ${label} غير مفعّلة لمؤسستك.`);
      },
    };
  };
}
