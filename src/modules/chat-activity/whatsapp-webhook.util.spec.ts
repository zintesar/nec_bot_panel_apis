import {
  iterTextMessages,
  iterIncomingMessages,
  iterMessageStatuses,
} from './whatsapp-webhook.util';

describe('iterTextMessages', () => {
  it('should extract messages from smb_message_echoes sample payload', () => {
    const payload = {
      sample: {
        field: 'smb_message_echoes',
        value: {
          messaging_product: 'whatsapp',
          metadata: {
            display_phone_number: '16505551111',
            phone_number_id: '123456123',
          },
          message_echoes: [
            {
              from: '16315551181',
              to: '11234567890',
              id: 'ABGGFlA5Fpa',
              timestamp: '1504902988',
              type: 'text',
              text: {
                body: 'this is a text message',
              },
            },
          ],
        },
      },
      sub_field_options: null,
      sample_context_metadata: null,
    };

    const result = iterTextMessages(payload);
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({
      from: '16315551181',
      to: '11234567890',
      sender: '16315551181',
      recipient: '11234567890',
      body: 'this is a text message',
      messageId: 'ABGGFlA5Fpa',
      timestamp: '1504902988',
      type: 'text',
      name: '',
      displayPhoneNumber: '16505551111',
      isEcho: true,
    });
  });

  it('should extract messages from live webhook smb_message_echoes payload', () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: '123456',
          changes: [
            {
              field: 'smb_message_echoes',
              value: {
                messaging_product: 'whatsapp',
                metadata: {
                  display_phone_number: '16505551111',
                  phone_number_id: '123456123',
                },
                message_echoes: [
                  {
                    from: '16315551181',
                    to: '11234567890',
                    id: 'ABGGFlA5Fpa',
                    timestamp: '1504902988',
                    type: 'text',
                    text: {
                      body: 'outgoing echo message',
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const result = iterTextMessages(payload);
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({
      from: '16315551181',
      to: '11234567890',
      sender: '16315551181',
      recipient: '11234567890',
      body: 'outgoing echo message',
      messageId: 'ABGGFlA5Fpa',
      timestamp: '1504902988',
      type: 'text',
      name: '',
      displayPhoneNumber: '16505551111',
      isEcho: true,
    });
  });

  it('should extract standard incoming user messages', () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          id: '123456',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: {
                  display_phone_number: '16505551111',
                  phone_number_id: '123456123',
                },
                contacts: [
                  {
                    profile: { name: 'John Doe' },
                    wa_id: '11234567890',
                  },
                ],
                messages: [
                  {
                    from: '11234567890',
                    id: 'wamid.HBgL',
                    timestamp: '1504902988',
                    type: 'text',
                    text: {
                      body: 'hello world',
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const result = iterTextMessages(payload);
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({
      from: '11234567890',
      sender: '11234567890',
      body: 'hello world',
      messageId: 'wamid.HBgL',
      timestamp: '1504902988',
      type: 'text',
      name: 'John Doe',
      displayPhoneNumber: '16505551111',
    });
  });

  it('should safely ignore non-text messages or empty payloads', () => {
    expect(iterTextMessages(null)).toEqual([]);
    expect(iterTextMessages({})).toEqual([]);
    expect(
      iterTextMessages({
        sample: {
          field: 'smb_message_echoes',
          value: {
            message_echoes: [
              {
                from: '16315551181',
                type: 'image',
                image: { id: 'img1' },
              },
            ],
          },
        },
      }),
    ).toEqual([]);
  });
});

describe('iterMessageStatuses', () => {
  it('should extract sent, delivered, read, and failed statuses from webhook payload', () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                statuses: [
                  {
                    id: 'wamid.1',
                    status: 'delivered',
                    timestamp: '1700000100',
                    recipient_id: '8801700000000',
                  },
                  {
                    id: 'wamid.2',
                    status: 'read',
                    timestamp: '1700000200',
                    recipient_id: '8801700000000',
                  },
                  {
                    id: 'wamid.3',
                    status: 'unknown_ignored',
                    timestamp: '1700000300',
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    expect(iterMessageStatuses(payload)).toEqual([
      {
        messageId: 'wamid.1',
        status: 'delivered',
        timestamp: '1700000100',
        recipientId: '8801700000000',
        errors: undefined,
      },
      {
        messageId: 'wamid.2',
        status: 'read',
        timestamp: '1700000200',
        recipientId: '8801700000000',
        errors: undefined,
      },
    ]);
  });

  it('should safely return empty array for null or empty payloads', () => {
    expect(iterMessageStatuses(null)).toEqual([]);
    expect(iterMessageStatuses({})).toEqual([]);
  });
});

describe('iterIncomingMessages (media support)', () => {
  it('should extract image messages with caption and metadata', () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { display_phone_number: '16505551111' },
                contacts: [{ profile: { name: 'Alice' }, wa_id: '8801711111111' }],
                messages: [
                  {
                    from: '8801711111111',
                    id: 'wamid.img.1',
                    timestamp: '1700000100',
                    type: 'image',
                    image: {
                      id: 'media-img-123',
                      mime_type: 'image/jpeg',
                      sha256: 'abc123sha',
                      caption: 'Receipt screenshot',
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    expect(iterIncomingMessages(payload)).toEqual([
      {
        from: '8801711111111',
        sender: '8801711111111',
        body: 'Receipt screenshot',
        messageId: 'wamid.img.1',
        timestamp: '1700000100',
        type: 'image',
        name: 'Alice',
        displayPhoneNumber: '16505551111',
        media: {
          id: 'media-img-123',
          mimeType: 'image/jpeg',
          sha256: 'abc123sha',
          caption: 'Receipt screenshot',
        },
      },
    ]);
  });

  it('should extract audio and voice note messages', () => {
    const payload = {
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { display_phone_number: '16505551111' },
                messages: [
                  {
                    from: '8801711111111',
                    id: 'wamid.aud.1',
                    timestamp: '1700000200',
                    type: 'audio',
                    audio: {
                      id: 'media-aud-456',
                      mime_type: 'audio/ogg; codecs=opus',
                      sha256: 'def456sha',
                      voice: true,
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    expect(iterIncomingMessages(payload)).toEqual([
      {
        from: '8801711111111',
        sender: '8801711111111',
        body: '',
        messageId: 'wamid.aud.1',
        timestamp: '1700000200',
        type: 'audio',
        name: '',
        displayPhoneNumber: '16505551111',
        media: {
          id: 'media-aud-456',
          mimeType: 'audio/ogg; codecs=opus',
          sha256: 'def456sha',
          isVoice: true,
        },
      },
    ]);
  });
});

