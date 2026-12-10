/**
 * Minimal WebAuthn browser helpers (base64url <-> ArrayBuffer + credential serialization).
 */

export function isWebAuthnSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.credentials)
  );
}

export function base64UrlToBuffer(value: string): ArrayBuffer {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function bufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function formatWebAuthnError(err: unknown): Error {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError') {
      return new Error('Passkey prompt was cancelled or timed out.');
    }
    if (err.name === 'InvalidStateError') {
      return new Error('A passkey for this device is already registered on this account.');
    }
    if (err.name === 'SecurityError') {
      return new Error('Passkeys require HTTPS (or localhost) with a matching domain.');
    }
  }
  return err instanceof Error ? err : new Error(String(err));
}

export async function createBrowserPasskey(publicKeyJson: Record<string, any>): Promise<Record<string, unknown>> {
  if (!isWebAuthnSupported()) {
    throw new Error('This browser does not support Passkeys (WebAuthn).');
  }
  const publicKey = {
    ...publicKeyJson,
    challenge: base64UrlToBuffer(publicKeyJson.challenge),
    user: {
      ...publicKeyJson.user,
      id: base64UrlToBuffer(publicKeyJson.user.id),
    },
    excludeCredentials: Array.isArray(publicKeyJson.excludeCredentials)
      ? publicKeyJson.excludeCredentials.map((c: any) => ({
          ...c,
          id: base64UrlToBuffer(c.id),
        }))
      : [],
  } as PublicKeyCredentialCreationOptions;

  let cred: Credential | null;
  try {
    cred = await navigator.credentials.create({ publicKey });
  } catch (err) {
    throw formatWebAuthnError(err);
  }
  if (!cred || !(cred instanceof PublicKeyCredential)) {
    throw new Error('No passkey credential was created.');
  }
  const response = cred.response as AuthenticatorAttestationResponse;
  const transports =
    typeof response.getTransports === 'function' ? response.getTransports() : undefined;

  return {
    id: cred.id,
    rawId: bufferToBase64Url(cred.rawId),
    type: cred.type,
    authenticatorAttachment: (cred as any).authenticatorAttachment ?? undefined,
    clientExtensionResults: cred.getClientExtensionResults?.() ?? {},
    response: {
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      attestationObject: bufferToBase64Url(response.attestationObject),
      ...(transports ? { transports } : {}),
    },
  };
}

export async function getBrowserPasskeyAssertion(
  publicKeyJson: Record<string, any>
): Promise<Record<string, unknown>> {
  if (!isWebAuthnSupported()) {
    throw new Error('This browser does not support Passkeys (WebAuthn).');
  }
  const publicKey: PublicKeyCredentialRequestOptions = {
    ...publicKeyJson,
    challenge: base64UrlToBuffer(publicKeyJson.challenge),
    allowCredentials: Array.isArray(publicKeyJson.allowCredentials)
      ? publicKeyJson.allowCredentials.map((c: any) => ({
          ...c,
          id: base64UrlToBuffer(c.id),
        }))
      : undefined,
  };

  let cred: Credential | null;
  try {
    cred = await navigator.credentials.get({ publicKey });
  } catch (err) {
    throw formatWebAuthnError(err);
  }
  if (!cred || !(cred instanceof PublicKeyCredential)) {
    throw new Error('No passkey assertion was returned.');
  }
  const response = cred.response as AuthenticatorAssertionResponse;

  return {
    id: cred.id,
    rawId: bufferToBase64Url(cred.rawId),
    type: cred.type,
    authenticatorAttachment: (cred as any).authenticatorAttachment ?? undefined,
    clientExtensionResults: cred.getClientExtensionResults?.() ?? {},
    response: {
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      authenticatorData: bufferToBase64Url(response.authenticatorData),
      signature: bufferToBase64Url(response.signature),
      ...(response.userHandle ? { userHandle: bufferToBase64Url(response.userHandle) } : {}),
    },
  };
}
