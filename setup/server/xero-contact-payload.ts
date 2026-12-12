export interface XeroContactPayloadInput {
  name: string;
  email?: string;
  address?: string;
  isStantonHillierParkerWorkOrder?: boolean;
}

export function buildXeroContactPayload(input: XeroContactPayloadInput): Record<string, unknown> {
  const contact: Record<string, unknown> = {
    name: input.name,
    emailAddress: input.email || undefined,
  };

  if (
    input.isStantonHillierParkerWorkOrder === true
    && typeof input.address === "string"
    && input.address.trim()
  ) {
    contact.addresses = [{
      addressType: "POBOX",
      addressLine1: input.address.trim(),
    }];
  }

  return contact;
}