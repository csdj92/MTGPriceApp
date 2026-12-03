import React from 'react';
import { View, TouchableOpacity, StyleSheet, Text } from 'react-native';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';

const Icon = MaterialCommunityIcons as any;

export type CameraControlsProps = {
  isScanningPaused: boolean;
  onPausePress: () => void;
  onClosePress: () => void;
  /** Whether scanned cards are added as foil copies. */
  isFoil?: boolean;
  onFoilPress?: () => void;
};

const CameraControls: React.FC<CameraControlsProps> = ({
  isScanningPaused,
  onPausePress,
  onClosePress,
  isFoil = false,
  onFoilPress,
}) => {
  return (
    <View style={styles.container}>
      {onFoilPress && (
        <TouchableOpacity
          style={[styles.button, isFoil && styles.foilOn]}
          onPress={onFoilPress}
          accessibilityRole="switch"
          accessibilityState={{ checked: isFoil }}
          accessibilityLabel={isFoil ? 'Adding scans as foil. Tap for normal' : 'Adding scans as normal. Tap for foil'}
        >
          <Icon name="star-four-points" size={20} color={isFoil ? '#1A1A2E' : 'white'} />
          <Text style={[styles.foilLabel, isFoil && styles.foilLabelOn]}>FOIL</Text>
        </TouchableOpacity>
      )}

      <TouchableOpacity
        style={styles.button}
        onPress={onPausePress}
        accessibilityLabel={isScanningPaused ? "Resume scanning" : "Pause scanning"}
      >
        <Icon
          name={isScanningPaused ? "play" : "pause"}
          size={24}
          color="white"
        />
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.button}
        onPress={onClosePress}
        accessibilityLabel="Close scanner"
      >
        <Icon name="close" size={24} color="white" />
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'column',
    gap: 16,
  },
  button: {
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    width: 48,
    height: 48,
    borderRadius: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  foilOn: {
    backgroundColor: '#F5C542',
  },
  foilLabel: {
    color: 'white',
    fontSize: 8,
    fontWeight: '800',
    marginTop: -2,
  },
  foilLabelOn: {
    color: '#1A1A2E',
  },
});

export default CameraControls; 