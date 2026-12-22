import React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { LocationService, useSettingsStore } from '@pulse/core-logic';
import { Select } from './ui';

interface LocationSelectorProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'> {
  selectedLocationId?: string;
  onLocationChange: (locationId: string) => void;
}

/** A list of the locations in use. Put it in a Field for its label. */
export const LocationSelector: React.FC<LocationSelectorProps> = ({ selectedLocationId, onLocationChange, ...rest }) => {
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const locations = useLiveQuery(() => LocationService.getAllLocations(workspaceId), [workspaceId]);

  return (
    <Select {...rest} value={selectedLocationId ?? ''} disabled={!locations} onChange={(e) => onLocationChange(e.target.value)}>
      {locations?.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
    </Select>
  );
};
