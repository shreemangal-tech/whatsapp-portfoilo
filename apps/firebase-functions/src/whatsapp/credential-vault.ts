import { SecretBox } from '@clinic/security';

export interface SealedWhatsAppCredentials {
  accessTokenCiphertext: string;
  verifyTokenCiphertext: string;
  registrationPinCiphertext: string | null;
  tokenKeyVersion: number;
}
/** Every field is authenticated against its tenant, resource and purpose. */
export class WhatsAppCredentialVault {
  private readonly boxes = new Map<number, SecretBox>();
  constructor(
    readonly currentVersion: number,
    currentKey: string,
    previousKeys: Readonly<Record<string, string>> = {},
  ) {
    if (!Number.isSafeInteger(currentVersion) || currentVersion < 1)
      throw new Error('WHATSAPP_ENCRYPTION_CONFIGURATION_INVALID');
    try {
      for (const [version, key] of Object.entries(previousKeys)) {
        const number = Number(version);
        if (
          !Number.isSafeInteger(number) ||
          number < 1 ||
          String(number) !== version ||
          (number === currentVersion &&
            key.toLowerCase() !== currentKey.toLowerCase())
        )
          throw new Error();
        this.boxes.set(number, new SecretBox(key));
      }
      this.boxes.set(currentVersion, new SecretBox(currentKey));
    } catch {
      throw new Error('WHATSAPP_ENCRYPTION_CONFIGURATION_INVALID');
    }
  }
  seal(
    clinicId: string,
    id: string,
    credentials: {
      accessToken: string;
      verifyToken: string;
      registrationPin: string | null;
    },
  ): SealedWhatsAppCredentials {
    const box = this.box(this.currentVersion);
    const seal = (field: string, value: string) =>
      box.seal(value, `${clinicId}/${id}/${field}`);
    return {
      accessTokenCiphertext: seal('access', credentials.accessToken),
      verifyTokenCiphertext: seal('verify', credentials.verifyToken),
      registrationPinCiphertext:
        credentials.registrationPin === null
          ? null
          : seal('registration', credentials.registrationPin),
      tokenKeyVersion: this.currentVersion,
    };
  }
  open(clinicId: string, id: string, sealed: SealedWhatsAppCredentials) {
    const box = this.box(sealed.tokenKeyVersion);
    const open = (field: string, value: string) =>
      box.open(value, `${clinicId}/${id}/${field}`);
    return {
      accessToken: open('access', sealed.accessTokenCiphertext),
      verifyToken: open('verify', sealed.verifyTokenCiphertext),
      registrationPin:
        sealed.registrationPinCiphertext === null
          ? null
          : open('registration', sealed.registrationPinCiphertext),
    };
  }
  private box(version: number) {
    const box = this.boxes.get(version);
    if (!box) throw new Error('WHATSAPP_ENCRYPTION_KEY_UNAVAILABLE');
    return box;
  }
  sealPortalCode(clinicId: string, challengeId: string, code: string) {
    if (!/^\d{6}$/.test(code)) throw new Error('PORTAL_CODE_INVALID');
    return {
      encryptedCode: this.box(this.currentVersion).seal(
        code,
        `${clinicId}/${challengeId}/portal-verification-code`,
      ),
      keyVersion: this.currentVersion,
    };
  }
  sealPortalToken(clinicId: string, notificationId: string, token: string) {
    if (!/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(token))
      throw new Error('PORTAL_TOKEN_INVALID');
    return {
      encryptedToken: this.box(this.currentVersion).seal(
        token,
        `${clinicId}/${notificationId}/appointment-portal-token`,
      ),
      keyVersion: this.currentVersion,
    };
  }
  openPortalToken(
    clinicId: string,
    notificationId: string,
    sealed: { encryptedToken: string; keyVersion: number },
  ) {
    const token = this.box(sealed.keyVersion).open(
      sealed.encryptedToken,
      `${clinicId}/${notificationId}/appointment-portal-token`,
    );
    if (!/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(token))
      throw new Error('PORTAL_TOKEN_INVALID');
    return token;
  }
  openPortalCode(
    clinicId: string,
    challengeId: string,
    sealed: { encryptedCode: string; keyVersion: number },
  ) {
    const code = this.box(sealed.keyVersion).open(
      sealed.encryptedCode,
      `${clinicId}/${challengeId}/portal-verification-code`,
    );
    if (!/^\d{6}$/.test(code)) throw new Error('PORTAL_CODE_INVALID');
    return code;
  }
}

export function firebaseWhatsAppVault(env: NodeJS.ProcessEnv) {
  const key = env.FIREBASE_WHATSAPP_ENCRYPTION_KEY;
  const version = env.FIREBASE_WHATSAPP_ENCRYPTION_KEY_VERSION;
  const previous = env.FIREBASE_WHATSAPP_ENCRYPTION_KEYS_JSON;
  if (key === undefined && version === undefined && previous === undefined)
    return null;
  try {
    if (key === undefined) throw new Error();
    const keys: unknown = previous === undefined ? {} : JSON.parse(previous);
    if (
      typeof keys !== 'object' ||
      keys === null ||
      Array.isArray(keys) ||
      Object.values(keys).some((value) => typeof value !== 'string')
    )
      throw new Error();
    return new WhatsAppCredentialVault(
      Number(version ?? '1'),
      key,
      keys as Record<string, string>,
    );
  } catch {
    throw new Error('WHATSAPP_ENCRYPTION_CONFIGURATION_INVALID');
  }
}
