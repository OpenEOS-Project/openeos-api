/** The parts of Zammad's API responses OpenEOS reads. */

export interface ZammadTicket {
  id: number;
  number: string;
  title: string;
  state?: string;
  state_id?: number;
  created_at?: string;
  updated_at?: string;
  last_contact_at?: string | null;
  customer?: string;
  group?: string;
}

export interface ZammadAttachment {
  id: number;
  filename: string;
  size?: string | number;
  preferences?: Record<string, unknown> & {
    'Content-Type'?: string;
    'Mime-Type'?: string;
    'Content-ID'?: string;
  };
}

export interface ZammadArticle {
  id: number;
  ticket_id: number;
  created_at: string;
  sender: string;
  type: string;
  internal: boolean;
  from?: string | null;
  subject?: string | null;
  body: string;
  content_type: string;
  attachments?: ZammadAttachment[];
}

export interface ZammadCreateTicketBody {
  title: string;
  group: string;
  customer_id: string;
  tags?: string;
  article: {
    subject: string;
    body: string;
    content_type: 'text/plain';
    type: 'web';
    sender: 'Customer';
    internal: false;
    attachments?: ZammadUploadAttachment[];
  };
}

/** A file sent along with a new ticket or article (base64). */
export interface ZammadUploadAttachment {
  filename: string;
  data: string;
  'mime-type': string;
}

export interface ZammadAttachmentContent {
  data: Buffer;
  contentType: string;
}
