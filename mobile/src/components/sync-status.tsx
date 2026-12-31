import { useNetworkState } from 'expo-network';
import { Text } from 'react-native';
import { useScreenSync } from '../lib/screen-read';
import { useAppearance } from '../lib/appearance';
export function SyncStatus({path}:{path:string}) {
  const status=useScreenSync(path),{theme}=useAppearance();
  const network = useNetworkState();
  // A warm cached response can be stale during a healthy background refresh.
  if (!status?.stale || (network.isConnected !== false && network.isInternetReachable !== false)) return null;
  return <Text accessibilityLiveRegion="polite" style={{fontFamily:theme.font.body,color:theme.textMuted,fontSize:12,lineHeight:18,marginBottom:12}}>Saved copy · last synced {new Date(status.savedAt).toLocaleString('en-NG',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}. Updates need a connection.</Text>;
}
