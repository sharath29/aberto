/**
 * A light that runs round the border of the dark graph while Aberto writes new facts into it, and fades out a few seconds after
 * the last one lands (see useGraph's `updating`). It sits over the canvas and takes no clicks. Place it inside a positioned
 * container with rounded corners; it follows them. Screen readers hear "Updating the graph" once, when it starts.
 */
export function UpdatingGlow({ on }: { on: boolean }) {
  return (
    <>
      <span aria-hidden="true" data-on={on} className="graph-glow" />
      <span role="status" className="sr-only">{on ? "Updating the graph" : ""}</span>
    </>
  );
}
