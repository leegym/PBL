@echo off
chcp 65001 > nul
npx -y concurrently -k -n "BOARD,LIFE,NGROK" -c "cyan,yellow,green" ^
  "cd /d C:\Project\PBL\board_server && node server.js" ^
  "cd /d C:\Project\PBL\life_server && python -u server.py" ^
  "C:\ngrok\ngrok.exe http 8080 --url https://repose-scarecrow-matrix.ngrok-free.dev --log=stdout"