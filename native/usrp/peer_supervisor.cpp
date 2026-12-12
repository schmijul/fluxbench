// Fixed launcher for two trusted programs inside the existing local jail.
#include <cerrno>
#include <cstdio>
#include <cstdlib>
#include <fcntl.h>
#include <signal.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>

namespace {
constexpr int wireFd=3;
pid_t launch(int here,int other,const char* path,const char* role) {
    const pid_t pid=fork();
    if(pid!=0)return pid;
    close(other);
    if(here==wireFd){
        if(fcntl(here,F_SETFD,0)<0)_exit(126);
    }else{
        if(dup2(here,wireFd)<0)_exit(126);
        close(here);
    }
    if(setenv("FLUXBENCH_PAIR_ROLE",role,1)!=0 ||
       setenv("FLUXBENCH_DIRECT_PAIR","1",1)!=0)_exit(126);
    execl(path,path,static_cast<char*>(nullptr));
    _exit(127);
}

pid_t reap(pid_t pid,int& status) {
    pid_t result;
    do {result=waitpid(pid,&status,0);} while(result<0 && errno==EINTR);
    return result;
}
void stop(pid_t pid) {
    if(pid<=0)return;
    kill(pid,SIGKILL);
    int status=0;
    reap(pid,status);
}
bool report(const char* role,int status) {
    if(WIFEXITED(status) && WEXITSTATUS(status)==0)return true;
    if(WIFEXITED(status))std::fprintf(stderr,"%s exited %d\n",role,WEXITSTATUS(status));
    else if(WIFSIGNALED(status))std::fprintf(stderr,"%s terminated by signal %d\n",role,WTERMSIG(status));
    else std::fprintf(stderr,"%s failed\n",role);
    return false;
}
}

int main() {
    int pair[2];
    if(socketpair(AF_UNIX,SOCK_SEQPACKET|SOCK_CLOEXEC,0,pair)<0){
        std::perror("Creating isolated I/Q wire");return 2;
    }
    if(shutdown(pair[0],SHUT_WR)<0 || shutdown(pair[1],SHUT_RD)<0){
        std::perror("Setting isolated I/Q wire direction");return 2;
    }
    const pid_t rx=launch(pair[0],pair[1],"/run/rx-client","rx");
    const pid_t tx=rx>0?launch(pair[1],pair[0],"/run/tx-client","tx"):-1;
    close(pair[0]);
    close(pair[1]);
    if(rx<=0 || tx<=0){
        std::perror("Launching isolated UHD peers");stop(rx);stop(tx);return 2;
    }
    int status=0;
    const auto first=reap(-1,status);
    if(first!=rx && first!=tx){
        std::perror("Waiting for isolated UHD peers");stop(rx);stop(tx);return 2;
    }
    const bool received=first==rx;
    const auto other=received?tx:rx;
    if(!report(received?"RX":"TX",status)){stop(other);return 2;}
    if(reap(other,status)!=other){
        std::perror("Waiting for remaining UHD peer");stop(other);return 2;
    }
    if(!report(received?"TX":"RX",status))return 2;
    std::puts("Both isolated UHD programs completed");
}
