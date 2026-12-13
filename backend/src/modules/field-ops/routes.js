// Field operations unit: distributions (with recipients) and the stock they draw from. Needs the unit switched on.
import distributionRoutes from "./distributions.js";
import stockRoutes from "./stock.js";

export default async function fieldOpsRoutes(app) {
  await app.register(distributionRoutes);
  await app.register(stockRoutes);
}
