import { CardType, Transport } from '../../../src';
import { rotateKey } from '../../../src/apdu/ota/keyRotation';
import { KeyRotationAPIError } from '../../../src/apdu/ota/keyRotationApi';
import type { APIOptions } from '../../../src/apdu/ota/types';

// Resends wait for retryAfter; skip the wait.
jest.mock('../../../src/utils', () => ({
  ...jest.requireActual('../../../src/utils'),
  delay: jest.fn(async () => undefined),
}));

const SSD_AID = 'A000000151535041';
const SELECT_SSD = `00A4040008${SSD_AID}`;
const SELECT_ISD = '00A4040008A000000151000000';

const INIT_UPDATE = '8050000008' + '11'.repeat(8) + '00';
const EXT_AUTH = '8482110010' + '22'.repeat(16) + '00';
const PUT_SSD_KEY = '84D80A814B' + '33'.repeat(0x4b) + '00';
const PUT_TOKEN_KEY = '84D8700191' + '44'.repeat(0x91) + '00';
const PUT_ISD_KEY = '84D801814B' + '55'.repeat(0x4b) + '00';

// The plan of a Pro card that was never rotated (docs section 3.2)
const PRO_PLAN = [
  { domain: 'ssd', select: SELECT_SSD, apdus: [INIT_UPDATE, EXT_AUTH, PUT_SSD_KEY] },
  { domain: 'isd', select: SELECT_ISD, apdus: [INIT_UPDATE, EXT_AUTH, PUT_TOKEN_KEY, PUT_ISD_KEY] },
  { domain: 'isd', select: SELECT_ISD, apdus: [INIT_UPDATE, EXT_AUTH] },
  { domain: 'ssd', select: SELECT_SSD, apdus: [INIT_UPDATE, EXT_AUTH] },
];

const decodePayload = (options: APIOptions) => {
  const token = JSON.parse(options.body).payload as string;
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64').toString());
};

const jsonResponse = (status: number, body: unknown) =>
  ({ status, text: async () => JSON.stringify(body) } as unknown as Response);

// 'drop': the API handles the request but its answer is lost on the way back
type Fault = { status: number; body: unknown } | Error | 'drop';

/**
 * A key rotation API that runs the plan. `faults` maps an endpoint (flows, sessions, responses, cancel)
 * to the errors its next calls answer, before it answers normally.
 */
const fakeApi = (plan = PRO_PLAN, faults: Record<string, Fault[]> = {}) => {
  const calls: { endpoint: string; payload: Record<string, unknown> }[] = [];
  const submitted: { step: number; response: string }[] = [];
  let sessionIndex = -1;
  let stepIndex = 0;
  let open = false;

  const command = () => ({
    flowId: 'f1',
    sessionId: `s${sessionIndex}`,
    domain: plan[sessionIndex].domain,
    status: 'continue',
    ...(stepIndex === 0 ? { select: plan[sessionIndex].select } : {}),
    step: stepIndex,
    apdu: plan[sessionIndex].apdus[stepIndex],
    flowState: 'ACTIVE',
  });

  const handle = (endpoint: string, payload: Record<string, unknown>) => {
    switch (endpoint) {
      case 'flows':
        return jsonResponse(200, {
          flowId: 'f1',
          expiresAt: '',
          sessions: plan.map(({ domain }) => ({ domain, steps: [] })),
          next: { domain: plan[0].domain },
        });
      case 'sessions':
        if (!open) {
          sessionIndex += 1;
          stepIndex = 0;
          open = true;
        }
        return jsonResponse(200, command());
      case 'responses': {
        const { step, response } = payload as { step: number; response: string };
        // A resend of the step already answered gives the same result
        if (step !== stepIndex - 1) {
          expect(step).toBe(stepIndex);
          submitted.push({ step, response });
          stepIndex += 1;
        }
        if (stepIndex < plan[sessionIndex].apdus.length) return jsonResponse(200, command());
        open = false;
        const last = sessionIndex === plan.length - 1;
        return jsonResponse(200, {
          flowId: 'f1',
          sessionId: `s${sessionIndex}`,
          domain: plan[sessionIndex].domain,
          status: 'done',
          flowState: last ? 'DONE' : 'ACTIVE',
          ...(last ? {} : { next: { domain: plan[sessionIndex + 1].domain } }),
        });
      }
      case 'cancel':
        return jsonResponse(200, { flowId: 'f1', cancelled: true });
      default:
        throw new Error(`unexpected endpoint ${endpoint}`);
    }
  };

  const callAPI = jest.fn(async (url: string, options: APIOptions) => {
    const endpoint = url.split('/').pop() as string;
    const payload = decodePayload(options);
    calls.push({ endpoint, payload });
    const fault = faults[endpoint]?.shift();
    if (fault instanceof Error) throw fault;
    if (fault && fault !== 'drop') return jsonResponse(fault.status, fault.body);
    const answer = handle(endpoint, payload);
    if (fault === 'drop') throw new Error('answer lost');
    return answer;
  });

  const endpoints = () => calls.map(({ endpoint }) => endpoint);
  return { callAPI, calls, submitted, endpoints };
};

type Sent = { header: string; data: string };

/**
 * A card that answers a 4-byte response to the key rotation commands and 9000 to anything else.
 * `answers` overrides the response by header.
 */
const fakeCard = ({
  cardType = CardType.Pro,
  answers = {},
}: { cardType?: CardType; answers?: Record<string, string | Error> } = {}) => {
  const sent: Sent[] = [];
  const transport = {
    cardType,
    request: jest.fn(async (command: string, data: string) => {
      // command = pid(00) cmdLen(09) CLA INS P1 P2 ...; data ends with a 1-byte XOR checksum.
      const header = command.slice(4, 12).toUpperCase();
      const body = data.slice(0, -2).toUpperCase();
      sent.push({ header, data: body });
      const answer = answers[header];
      if (answer instanceof Error) throw answer;
      if (answer) return answer;
      if (/^(8050|8482|84D8)/.test(header)) return 'CAFE' + header.slice(2, 4) + '009000';
      return '9000';
    }),
  } as unknown as Transport;
  const sessionCommands = () => sent.map(({ header, data }) => header + data);
  return { transport, sent, sessionCommands };
};

const apduWithoutLengths = (apdu: string) => {
  const lc = parseInt(apdu.slice(8, 10), 16);
  return apdu.slice(0, 8) + apdu.slice(10, 10 + lc * 2);
};

const params = (transport: Transport, callAPI: jest.Mock) => ({
  transport,
  cardId: 'CWP600000',
  apiSecret: 'secret',
  callAPI,
});

describe('rotateKey', () => {
  it('relays every command of a Pro flow between the API and the card', async () => {
    const api = fakeApi();
    const card = fakeCard();
    const progressCallback = jest.fn();
    await expect(rotateKey({ ...params(card.transport, api.callAPI), progressCallback })).resolves.toBeUndefined();

    // Each session: its SELECT, then its commands, nothing else in between
    const expected = PRO_PLAN.flatMap(({ select, apdus }) => [select, ...apdus].map(apduWithoutLengths));
    expect(card.sessionCommands()).toEqual(expected);
    const headers = card.sent.map(({ header }) => header);
    expect(headers).not.toContain('7F800000'); // no SE power off
    expect(headers).not.toContain('80CA00E0'); // the MCU cannot read the key information

    expect(api.endpoints()).toEqual([
      'flows',
      ...PRO_PLAN.flatMap(({ apdus }) => ['sessions', ...apdus.map(() => 'responses')]),
    ]);
    // Only the card id: the API finds out the keys itself
    expect(api.calls[0].payload.cwid).toBe('CWP600000');
    expect(Object.keys(api.calls[0].payload).sort()).toEqual(['cwid', 'exp', 'iat']);
    expect(api.submitted[0]).toEqual({ step: 0, response: 'CAFE50009000' });
    expect(progressCallback.mock.calls).toEqual([
      [1, 4],
      [2, 4],
      [3, 4],
      [4, 4],
    ]);
  });

  it('runs whatever plan the API gives, such as the sessions of a card already rotated', async () => {
    const plan = PRO_PLAN.slice(2); // authentication only
    const api = fakeApi(plan);
    const card = fakeCard();
    await expect(rotateKey(params(card.transport, api.callAPI))).resolves.toBeUndefined();
    expect(card.sessionCommands()).toEqual(
      plan.flatMap(({ select, apdus }) => [select, ...apdus].map(apduWithoutLengths))
    );
  });

  it('rejects other card types before touching the card', async () => {
    const api = fakeApi();
    const card = fakeCard({ cardType: CardType.Go });
    await expect(rotateKey(params(card.transport, api.callAPI))).rejects.toThrow('not supported');
    expect(card.transport.request).not.toHaveBeenCalled();
  });

  it('resends a response after a temporary error without sending the command to the card again', async () => {
    const api = fakeApi(PRO_PLAN, {
      responses: [{ status: 409, body: { error: { code: '40913', message: 'busy', retryAfter: 1 } } }],
    });
    const card = fakeCard();
    await expect(rotateKey(params(card.transport, api.callAPI))).resolves.toBeUndefined();
    expect(card.sessionCommands().filter((c) => c === apduWithoutLengths(INIT_UPDATE))).toHaveLength(4);
    expect(api.endpoints().filter((e) => e === 'responses')).toHaveLength(11 + 1);
  });

  it.each([
    ['a request that did not arrive', new Error('network down')],
    ['a request whose answer was lost', 'drop' as const],
  ])('resends %s without sending the command to the card again', async (_, fault) => {
    const api = fakeApi(PRO_PLAN, { responses: [fault], sessions: [fault] });
    const card = fakeCard();
    await expect(rotateKey(params(card.transport, api.callAPI))).resolves.toBeUndefined();
    expect(card.sessionCommands()).toHaveLength(PRO_PLAN.reduce((n, session) => n + 1 + session.apdus.length, 0));
    expect(api.submitted).toHaveLength(11);
  });

  it('gives up after three attempts and cancels the flow', async () => {
    const lost = new Error('network down');
    const api = fakeApi(PRO_PLAN, { responses: [lost, lost, lost] });
    const card = fakeCard();
    await expect(rotateKey(params(card.transport, api.callAPI))).rejects.toThrow('network down');
    expect(api.endpoints()).toEqual(['flows', 'sessions', 'responses', 'responses', 'responses', 'cancel']);
    expect(card.sessionCommands()).toEqual([SELECT_SSD, INIT_UPDATE].map(apduWithoutLengths));
  });

  it('stops at an error that ends the flow, without resending', async () => {
    const api = fakeApi(PRO_PLAN, {
      responses: [{ status: 422, body: { error: { code: '42210', message: 'card error', sw: '6982' } } }],
    });
    const card = fakeCard();
    const error = await rotateKey(params(card.transport, api.callAPI)).catch((e) => e);
    expect(error).toBeInstanceOf(KeyRotationAPIError);
    expect(error).toMatchObject({ code: '42210', sw: '6982', isFlowFatal: true });
    expect(api.endpoints()).toEqual(['flows', 'sessions', 'responses', 'cancel']);
  });

  it('reports a failing status word to the API instead of throwing', async () => {
    const api = fakeApi();
    const card = fakeCard({ answers: { '84821100': '6982' } });
    await rotateKey(params(card.transport, api.callAPI));
    expect(api.submitted[1]).toEqual({ step: 1, response: '6982' });
  });

  it('cancels the flow when the card connection fails', async () => {
    const api = fakeApi();
    const card = fakeCard({ answers: { '84D80A81': new Error('BLE disconnected') } });
    await expect(rotateKey(params(card.transport, api.callAPI))).rejects.toThrow('BLE disconnected');
    expect(api.endpoints()).toEqual(['flows', 'sessions', 'responses', 'responses', 'cancel']);
  });

  it('cancels the flow when the session SELECT fails, without sending the session to another applet', async () => {
    const api = fakeApi();
    const card = fakeCard({ answers: { '00A40400': '6A82' } });
    await expect(rotateKey(params(card.transport, api.callAPI))).rejects.toThrow('SELECT of the ssd failed: 6A82');
    expect(api.endpoints()).toEqual(['flows', 'sessions', 'cancel']);
    expect(card.transport.request).toHaveBeenCalledTimes(1); // the SELECT only, no INITIALIZE UPDATE
  });

  it('resends a response after a gateway error, without sending the command to the card again', async () => {
    const api = fakeApi(PRO_PLAN, { responses: [{ status: 502, body: '<html>Bad Gateway</html>' }] });
    const card = fakeCard();
    await expect(rotateKey(params(card.transport, api.callAPI))).resolves.toBeUndefined();
    expect(card.sessionCommands()).toHaveLength(PRO_PLAN.reduce((n, session) => n + 1 + session.apdus.length, 0));
    expect(api.submitted).toHaveLength(11);
  });

  it.each([
    [
      'a command that is not part of a key rotation',
      [{ ...PRO_PLAN[0], apdus: ['80E60C0003112233'] }],
      'not part of a key rotation: 80E6',
    ],
    [
      'a SELECT of another applet',
      [{ ...PRO_PLAN[0], select: '00A404000D436F6F6C57616C6C657450524F' }],
      'a SELECT that is not of the ssd',
    ],
    ['the SELECT of the other domain', [{ ...PRO_PLAN[0], select: SELECT_ISD }], 'a SELECT that is not of the ssd'],
    [
      'a first command without its SELECT',
      [{ ...PRO_PLAN[0], select: undefined as unknown as string }],
      'without its SELECT',
    ],
  ])('sends nothing to the card for %s, and cancels the flow', async (_, plan, message) => {
    const api = fakeApi(plan);
    const card = fakeCard();
    const error = await rotateKey(params(card.transport, api.callAPI)).catch((e) => e);
    expect(error.message).toContain(message);
    expect(error.message).not.toContain('112233'); // no command data
    expect(card.transport.request).not.toHaveBeenCalled();
    expect(api.endpoints()).toEqual(['flows', 'sessions', 'cancel']);
  });

  it.each([
    ['no sessions', { flowId: 'f1', sessions: [] }, 'a flow without sessions', ['flows', 'cancel']],
    ['sessions missing', { flowId: 'f1' }, 'a flow without sessions', ['flows', 'cancel']],
    ['no flow id', { sessions: [{ domain: 'ssd' }] }, 'a flow without an id', ['flows']],
  ])('rejects a flow with %s', async (_, flow, message, endpoints) => {
    const api = fakeApi(PRO_PLAN, { flows: [{ status: 200, body: flow }] });
    const card = fakeCard();
    await expect(rotateKey(params(card.transport, api.callAPI))).rejects.toThrow(message);
    expect(card.transport.request).not.toHaveBeenCalled();
    expect(api.endpoints()).toEqual(endpoints);
  });

  it.each([
    ['an unknown status', { status: 'weird', flowState: 'ACTIVE' }, 'an unknown status: weird'],
    ['no session id', { status: 'continue', domain: 'ssd', step: 0, apdu: INIT_UPDATE }, 'without a session id'],
    ['no command', { status: 'continue', domain: 'ssd', sessionId: 's0', step: 0 }, 'no command, session: s0'],
    [
      'an unknown domain',
      { status: 'continue', domain: 'x', sessionId: 's0', step: 0, apdu: INIT_UPDATE },
      'unknown domain',
    ],
  ])('rejects a step with %s and cancels the flow', async (_, step, message) => {
    const api = fakeApi(PRO_PLAN, { sessions: [{ status: 200, body: step }] });
    const card = fakeCard();
    await expect(rotateKey(params(card.transport, api.callAPI))).rejects.toThrow(message);
    expect(card.transport.request).not.toHaveBeenCalled();
    expect(api.endpoints()).toEqual(['flows', 'sessions', 'cancel']);
  });

  it('keeps the progress within its total when the API runs more sessions than planned', async () => {
    const api = fakeApi(PRO_PLAN, {
      flows: [{ status: 200, body: { flowId: 'f1', sessions: [{ domain: 'ssd' }, { domain: 'isd' }] } }],
    });
    const card = fakeCard();
    const progressCallback = jest.fn();
    await rotateKey({ ...params(card.transport, api.callAPI), progressCallback });
    expect(progressCallback.mock.calls).toEqual([
      [1, 2],
      [2, 2],
      [3, 3],
      [4, 4],
    ]);
  });

  it('still throws the original error when cancelling fails', async () => {
    const api = fakeApi(PRO_PLAN, { cancel: [new Error('cancel failed')] });
    const card = fakeCard({ answers: { '84D80A81': new Error('BLE disconnected') } });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(rotateKey(params(card.transport, api.callAPI))).rejects.toThrow('BLE disconnected');
    warn.mockRestore();
  });
});
