/** Shared Web MIDI output connection and channel message sender for standalone MIDI tools. */
export function createMidiToolOutput({ statusEl, channelEl }) {
    let midiOutput = null;

    function selectOutput(midiAccess) {
        const outputs = Array.from(midiAccess.outputs.values());
        return {
            outputs,
            selected: outputs.find(output => output.name.includes('IAC')) || outputs[0] || null
        };
    }

    async function init() {
        if (!navigator.requestMIDIAccess) {
            statusEl.textContent = 'Web MIDI not supported in this browser. Use Chrome or Edge.';
            statusEl.classList.add('error');
            return;
        }

        try {
            const midiAccess = await navigator.requestMIDIAccess();
            const { outputs, selected } = selectOutput(midiAccess);

            if (!selected) {
                statusEl.textContent = 'No MIDI outputs found. Connect a MIDI device or enable a virtual MIDI bus.';
                statusEl.classList.add('error');
                return;
            }

            midiOutput = selected;
            const outputNames = outputs.map(output => output.name).join(', ');
            statusEl.textContent = `Connected to: ${midiOutput.name} (Available: ${outputNames})`;
            statusEl.classList.add('connected');

            midiAccess.onstatechange = () => {
                const next = selectOutput(midiAccess).selected;
                midiOutput = next;
                if (midiOutput) {
                    statusEl.textContent = `Connected to: ${midiOutput.name}`;
                    statusEl.classList.remove('error');
                    statusEl.classList.add('connected');
                }
            };
        } catch (err) {
            statusEl.textContent = `MIDI Error: ${err.message}`;
            statusEl.classList.add('error');
        }
    }

    function currentChannel() {
        return parseInt(channelEl.value, 10) || 0;
    }

    function sendCC(cc, value) {
        if (!midiOutput) return;
        const channel = currentChannel();
        midiOutput.send([0xB0 + channel, cc, value]);
    }

    function sendNoteOn(note, velocity) {
        if (!midiOutput) return;
        const channel = currentChannel();
        midiOutput.send([0x90 + channel, note, velocity]);
    }

    function sendNoteOff(note) {
        if (!midiOutput) return;
        const channel = currentChannel();
        midiOutput.send([0x80 + channel, note, 0]);
    }

    return { init, sendCC, sendNoteOn, sendNoteOff };
}
