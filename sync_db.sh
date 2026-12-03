
#!/bin/bash

cd "$(dirname "$0")" || exit 1

while true; do
    clear
    echo "================================"
    echo "       INVENTORY DB SYNC"
    echo "================================"
    echo
    echo "1. Update local DB from inventory.sql"
    echo "2. Dump local DB to inventory.sql"
    echo "3. Exit"
    echo
    read -p "Select an option: " choice

    case "$choice" in
        1)
            echo
            echo "Restoring local database..."

            if [ ! -f inventory.sql ]; then
                echo "ERROR: inventory.sql not found."
                read -p "Press Enter to continue..."
                continue
            fi

            if [ -f inventory.db ]; then
                cp inventory.db inventory_backup.db
                rm inventory.db
            fi

            if sqlite3 inventory.db < inventory.sql; then
                echo "Database successfully restored!"
            else
                echo "ERROR: Restore failed."
                rm -f inventory.db
                if [ -f inventory_backup.db ]; then
                    mv inventory_backup.db inventory.db
                fi
            fi

            read -p "Press Enter to continue..."
            ;;

        2)
            echo
            echo "Exporting local database..."

            if [ ! -f inventory.db ]; then
                echo "ERROR: inventory.db not found."
            elif sqlite3 inventory.db ".dump" > inventory.sql; then
                echo "inventory.sql successfully updated!"
                echo "Remember to commit inventory.sql to Git."
            else
                echo "ERROR: Dump failed."
            fi

            read -p "Press Enter to continue..."
            ;;

        3)
            exit 0
            ;;

        *)
            echo "Invalid option."
            sleep 1
            ;;
    esac
done
