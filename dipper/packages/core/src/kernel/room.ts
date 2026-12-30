// Places for work that takes long, apart from a server's lanes. A run whose task has a room is taken
// only once there is a place, so one that waits is untouched: nothing it does can be cut off.

export interface Room {
  /** Takes a place and gives how to leave it, or undefined while the room is full. */
  readonly take: () => (() => void) | undefined;
}

/** A room for every kernel in this process that is given it. */
export function createRoom(places: number): Room {
  let taken = 0;
  return {
    take: () => {
      if (taken >= places) {
        return undefined;
      }
      taken += 1;
      let left = false;
      return () => {
        taken -= left ? 0 : 1;
        left = true;
      };
    },
  };
}
