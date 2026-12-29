"use client";
import { useFormStatus } from "react-dom";

export function StartButton() {
  const { pending } = useFormStatus();
  return (
    <button className="primary" disabled={pending}>
      {pending ? "Starting" : "Size the field"}
    </button>
  );
}
