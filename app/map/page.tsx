import MapView from "@/components/MapView";

export const metadata = { title: "ARslashplace · map" };

/** Top-down map of the world: street map, voxels and other players. */
export default function MapPage() {
  return <MapView />;
}
