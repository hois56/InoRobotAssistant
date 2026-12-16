// Three.js copy() serializes userData, which can contain circular robot/DOM
// references. Keep the class prototype (including material accessors), never
// the live instance. Using an instance as a prototype deoptimizes later draws
// of that instance in V8, even after the temporary view is gone.
export function renderCopySource(source) {
    return Object.assign(Object.create(Object.getPrototypeOf(source)), source, { userData: {} });
}
