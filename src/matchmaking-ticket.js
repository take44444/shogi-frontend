const ticketIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function isTicketId(value) {
  return typeof value === 'string' && ticketIdPattern.test(value);
}
