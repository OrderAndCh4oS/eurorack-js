export const EMPTY_EVENTS = Object.freeze([]);

const MAX_PENDING_MIDI = 1024;
const MAX_FUTURE_MIDI_SECONDS = 5;

function compareTimedEvents(a, b) {
    return a.audioTime - b.audioTime || a.arrivalOrder - b.arrivalOrder;
}

function collectDueEvents(pending, target, blockStart, blockEnd, sampleRate, blockSize) {
    target.length = 0;
    if (pending.length === 0) return;
    let write = 0;
    for (let index = 0; index < pending.length; index += 1) {
        const event = pending[index];
        if (event.audioTime < blockEnd) {
            event.sampleOffset = Math.max(0, Math.min(
                blockSize - 1,
                Math.round((event.audioTime - blockStart) * sampleRate)
            ));
            target.push(event);
        } else {
            if (write !== index) pending[write] = event;
            write += 1;
        }
    }
    pending.length = write;
    if (target.length > 1) target.sort(compareTimedEvents);
}

export function createMidiService() {
    const pendingNotes = [];
    const pendingClocks = [];
    const blockNotes = [];
    const blockClocks = [];
    const channelNotes = [];
    let arrivalOrder = 0;
    const cc = new Uint8Array(16 * 128);
    const bends = new Int16Array(16);
    const modWheel = new Uint8Array(16);
    return {
        push(data, audioTime = 0, nowTime = 0) {
            const status = Number.isFinite(data[0]) ? (data[0] & 0xff) : 0;
            const data1 = Number.isFinite(data[1]) ? (data[1] & 0x7f) : 0;
            const data2 = Number.isFinite(data[2]) ? (data[2] & 0x7f) : 0;
            const type = status & 0xf0;
            const channel = status & 0x0f;
            const baseNow = Number.isFinite(nowTime) ? nowTime : 0;
            const eventTime = Number.isFinite(audioTime)
                ? Math.min(audioTime, baseNow + MAX_FUTURE_MIDI_SECONDS)
                : baseNow;
            if (type === 0x80 || (type === 0x90 && data2 === 0)) {
                if (pendingNotes.length >= MAX_PENDING_MIDI) pendingNotes.shift();
                pendingNotes.push({ type: 'noteOff', channel, note: data1, velocity: 0, audioTime: eventTime, arrivalOrder: arrivalOrder++, sampleOffset: 0 });
            } else if (type === 0x90) {
                if (pendingNotes.length >= MAX_PENDING_MIDI) pendingNotes.shift();
                pendingNotes.push({ type: 'noteOn', channel, note: data1, velocity: data2, audioTime: eventTime, arrivalOrder: arrivalOrder++, sampleOffset: 0 });
            } else if (type === 0xb0) {
                cc[(channel << 7) | data1] = data2;
                if (data1 === 1) modWheel[channel] = data2;
            } else if (type === 0xe0) {
                bends[channel] = ((data2 << 7) | data1) - 8192;
            } else if (status === 0xf8 || status === 0xfa || status === 0xfb || status === 0xfc) {
                if (pendingClocks.length >= MAX_PENDING_MIDI) pendingClocks.shift();
                const clockType = status === 0xf8 ? 'clock' : status === 0xfa ? 'start' : status === 0xfb ? 'continue' : 'stop';
                pendingClocks.push({ type: clockType, audioTime: eventTime, arrivalOrder: arrivalOrder++, sampleOffset: 0 });
            }
        },
        beginBlock(blockStart, sampleRate, blockSize) {
            const blockEnd = blockStart + blockSize / sampleRate;
            collectDueEvents(pendingNotes, blockNotes, blockStart, blockEnd, sampleRate, blockSize);
            collectDueEvents(pendingClocks, blockClocks, blockStart, blockEnd, sampleRate, blockSize);
        },
        getNoteEvents(channel = null) {
            if (blockNotes.length === 0) return EMPTY_EVENTS;
            if (channel === null) return blockNotes;
            channelNotes.length = 0;
            for (let i = 0; i < blockNotes.length; i += 1) {
                if (blockNotes[i].channel === channel) channelNotes.push(blockNotes[i]);
            }
            return channelNotes.length ? channelNotes : EMPTY_EVENTS;
        },
        getClockEvents() {
            return blockClocks.length ? blockClocks : EMPTY_EVENTS;
        },
        endBlock() {
            blockNotes.length = 0;
            blockClocks.length = 0;
            channelNotes.length = 0;
        },
        getCCValue(channel, number) {
            return cc[((channel & 0x0f) << 7) | (number & 0x7f)];
        },
        getPitchBend(channel) {
            return bends[channel & 0x0f];
        },
        getModWheel(channel) {
            return modWheel[channel & 0x0f];
        }
    };
}
