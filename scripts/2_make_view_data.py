"""Makes the two small files behind the hotspot map and the monthly lines.
Usage: python 2_make_view_data.py <crashes_2023_2025.csv> <data folder>"""
import sys
import pandas as pd

crashes = pd.read_csv(sys.argv[1])
folder = sys.argv[2]

# Hotspots: one row per crash with a reliable location
points = crashes[crashes.geo_ok == 1][["lon", "lat", "year", "hour"]]
points.to_csv(f"{folder}/points.csv", index=False)

# Monthly lines: crash counts by year, month, district and hour (missing rows mean 0)
months = crashes.groupby(["year", "month", "district", "hour"]).size().rename("crashes").reset_index()
months.to_csv(f"{folder}/crashes_by_month.csv", index=False)
print(len(points), "points;", len(months), "month rows,", months.crashes.sum(), "crashes")
