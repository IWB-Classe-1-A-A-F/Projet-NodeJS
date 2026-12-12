import { createPauseSwitch } from "@projet/framework";

// Interrupteur partagé entre les middlewares globaux et la console.
export const pause = createPauseSwitch();