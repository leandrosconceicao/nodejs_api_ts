import mongoose from "mongoose";

import * as dotenv from "dotenv";

dotenv.config();

const url = process.env.DB_URL || "";

mongoose.set("strictQuery", false);

// A falha é tratada em app.ts, por asPromise
mongoose.connect(url).catch(() => {});

export default mongoose.connection;