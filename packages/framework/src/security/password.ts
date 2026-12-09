// Hachage bcrypt : sel aléatoire par mot de passe, coût explicite (BCRYPT_COST).

import bcrypt from "bcryptjs";

export type PasswordHasher = {
  readonly hash: (password: string) => Promise<string>;
  /** Sans empreinte (compte inexistant), compare quand même avec une empreinte factice : même durée de réponse. */
  readonly verify: (password: string, hash: string | undefined) => Promise<boolean>;
};

export const passwordHasher = (cost: number): PasswordHasher => {
  let dummy: Promise<string> | undefined;

  return {
    hash: (password) => bcrypt.hash(password, cost),
    verify: async (password, hash) => {
      dummy ??= bcrypt.hash("compte-inexistant", cost);
      const matches = await bcrypt.compare(password, hash ?? (await dummy));
      return hash !== undefined && matches;
    },
  };
};
