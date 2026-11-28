import mongoose, { Schema } from "mongoose";
import { businessDay } from "../utils/businessDay";
var ObjectId = mongoose.Types.ObjectId;

const counterSchema = new Schema({
    seq_value: { type: Number },
    storeCode: { type: ObjectId, ref: 'establishments' },
    day: { type: String },
}, {
    timestamps: true
});

// Parcial para conviver com os contadores antigos, que não têm o campo day
counterSchema.index({ storeCode: 1, day: 1 }, { unique: true, partialFilterExpression: { day: { $exists: true } } });

const Counters = mongoose.model("counters", counterSchema);

/** Próximo número de pedido da loja no dia operacional. O incremento é atômico. */
export async function nextOrderNumber(storeCode: unknown): Promise<number> {
    const counter = await Counters.findOneAndUpdate(
        { storeCode: String(storeCode), day: businessDay() },
        { $inc: { seq_value: 1 } },
        { upsert: true, new: true },
    );

    return counter!.seq_value!;
}

export default Counters;
