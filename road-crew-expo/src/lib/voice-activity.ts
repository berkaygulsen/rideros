/**
 * Whether anyone on the group channel currently has the floor.
 *
 * A module-level flag rather than React state, because the two sides of it
 * live on opposite shores: LiveKit's speaking participants are only visible
 * inside the room component, and the thing that needs to know is a background
 * location task with no component tree above it. A boolean in a module is the
 * whole bridge.
 *
 * It is deliberately not persisted and not shared between app launches — an
 * app that has just started is not in the middle of anyone's sentence.
 */
let speaking = false;

/** Called by the voice session whenever the set of speakers changes. */
export function setGroupSpeaking(value: boolean): void {
  speaking = value;
}

/**
 * True while a rider in the group is talking, so a warning waits for the gap.
 * False whenever voice is not connected at all, which is the solo case and
 * the whole of a ride with the mic off.
 */
export function isGroupSpeaking(): boolean {
  return speaking;
}
