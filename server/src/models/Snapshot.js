import mongoose from 'mongoose';

const snapshotSchema = new mongoose.Schema(
  {
    roomId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Room',
      required: true,
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    label: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 80,
    },
    language: {
      type: String,
      default: 'javascript',
      trim: true,
    },
    code: {
      type: String,
      required: true,
      maxlength: 102400,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: false }
);

snapshotSchema.index({ roomId: 1, createdAt: -1 });

export const Snapshot = mongoose.model('Snapshot', snapshotSchema);
